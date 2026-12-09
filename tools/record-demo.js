// Records docs/demo/isitai-demo.webm: a captioned walkthrough of every feature, driven through the
// real popup in Chromium against live public pages (CNET, chron.com, InfoQ, YouTube, Daily Maverick,
// the C2PA organisation's public test files) plus the c2pa-rs image fixtures. Needs network.
// Usage: npm run demo. The log lists every scene's cards so the run can be checked without the video.
//
// One page is recorded: the popup, centred left, with a caption bar and a panel on the right that
// shows a screenshot of the page being checked (refreshed per scene and after Show on page).
// Playwright's bundled ffmpeg has no editing filters, so the recording is used as-is, re-encoded
// only to keep the file small.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { serveFixtures, stageExtension, launch } = require("../tests/harness");

const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "docs", "demo");
const OUT = path.join(OUT_DIR, "isitai-demo.webm");
const SIZE = { width: 1024, height: 640 };
const SHORT = "https://www.youtube.com/shorts/KoOY36Glshc";
const C2PA = name => path.join(ROOT, "tests", "fixtures", "c2pa", name);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function findFfmpeg() {
  const cache = process.platform === "darwin" ? path.join(os.homedir(), "Library", "Caches", "ms-playwright")
    : process.platform === "win32" ? path.join(process.env.LOCALAPPDATA || "", "ms-playwright") : path.join(os.homedir(), ".cache", "ms-playwright");
  for (const dir of fs.existsSync(cache) ? fs.readdirSync(cache) : []) {
    if (!dir.startsWith("ffmpeg")) continue;
    for (const f of fs.readdirSync(path.join(cache, dir))) if (/^ffmpeg(-\w+)?(\.exe)?$/.test(f)) return path.join(cache, dir, f);
  }
  return null;
}

(async () => {
  const { server, origin } = await serveFixtures();
  const extDir = stageExtension(path.join(ROOT, "extension"));
  const videoDir = fs.mkdtempSync(path.join(os.tmpdir(), "isitai-demo-"));
  // The screencast records the window's content area, not an emulated viewport, so the window must be
  // taller than the video by the headless window chrome (about 139px). Measure once and relaunch.
  let chromeHeight = 139, context, extId;
  for (let attempt = 0; attempt < 2; attempt++) {
    ({ context, extId } = await launch(extDir, { recordVideo: { dir: videoDir, size: SIZE }, viewport: null, args: [`--window-size=${SIZE.width},${SIZE.height + chromeHeight}`] }));
    const probe = await context.newPage();
    const inner = await probe.evaluate(() => innerHeight);
    await probe.close();
    if (inner === SIZE.height) break;
    chromeHeight += SIZE.height - inner;
    await context.close();
    if (attempt === 1) throw new Error(`Could not get a ${SIZE.height}px content area (got ${inner}px)`);
  }
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  // The checked page is a separate tab that stays the *active* tab, because the popup reads
  // chrome.tabs.query({ active: true }). Its video is discarded; it appears as screenshots instead.
  const target = await context.newPage();
  await target.goto("about:blank");
  const popup = await context.newPage();
  await popup.addInitScript(() => { try { localStorage.setItem("act.seenHowTo", "1"); localStorage.setItem("act.tab", "page"); } catch {} });

  const dress = async (caption, withPage) => {
    await popup.addStyleTag({ content: `
      html { background: #e8e9ef; }
      body { margin: 64px 0 24px 40px; box-shadow: 0 8px 32px rgba(0,0,0,.15); border-radius: 12px; }
      #demo-caption { position: fixed; top: 0; left: 0; right: 0; height: 48px; display: flex; align-items: center; justify-content: center;
        font: 600 17px/1.3 -apple-system, system-ui, sans-serif; color: #fff; background: #1f2340; z-index: 99999; padding: 0 16px; text-align: center; }
      #demo-page { position: fixed; top: 72px; left: 456px; width: 540px; z-index: 99998; font: 12px/1.4 -apple-system, system-ui, sans-serif; color: #4b5068; }
      #demo-page img { display: block; width: 540px; height: 338px; object-fit: cover; object-position: top; border-radius: 8px; border: 1px solid #c9ccd8; background: #fff; }
      #demo-page span { display: block; margin-bottom: 6px; }` });
    await popup.evaluate(({ text, withPage }) => {
      let el = document.getElementById("demo-caption");
      if (!el) { el = document.createElement("div"); el.id = "demo-caption"; document.documentElement.append(el); }
      el.textContent = text;
      let panel = document.getElementById("demo-page");
      if (!panel) {
        panel = document.createElement("div"); panel.id = "demo-page";
        const label = document.createElement("span"); label.textContent = "The page being checked";
        const img = document.createElement("img"); img.alt = "";
        panel.append(label, img); document.documentElement.append(panel);
      }
      panel.hidden = !withPage;
    }, { text: caption, withPage });
  };
  const caption = text => popup.evaluate(t => { const el = document.getElementById("demo-caption"); if (el) el.textContent = t; }, text);
  const snap = async () => {
    const shot = await target.screenshot({ type: "jpeg", quality: 70 });
    await popup.evaluate(src => { const img = document.querySelector("#demo-page img"); if (img) img.src = src; }, `data:image/jpeg;base64,${shot.toString("base64")}`);
  };
  const settle = async (root = "#results-page") => {
    await popup.locator(`${root} [aria-busy="true"], ${root} [data-status="loading"]`).first().waitFor({ state: "detached", timeout: 40000 }).catch(() => {});
    await popup.locator('[aria-busy="true"]').waitFor({ state: "detached", timeout: 40000 }).catch(() => {});
  };
  // YouTube renders the description late; a real user would click Check again, so the demo does too.
  const retryUntilLoaded = async (tries = 3) => {
    for (let i = 0; i < tries; i++) {
      const pending = await popup.locator('#results-page .card [data-field="title"]', { hasText: "has not loaded" }).count();
      if (!pending) return;
      await sleep(3000); await popup.click("#check-page"); await settle();
    }
  };
  const openPopupOn = async (url, text, waitFor) => {
    await target.goto(url, { waitUntil: "domcontentloaded" });
    if (waitFor) await target.locator(waitFor).first().waitFor({ timeout: 25000 }).catch(() => {});
    await popup.goto(`chrome-extension://${extId}/popup.html`);
    await popup.evaluate(async targetUrl => {
      const me = await chrome.tabs.getCurrent();
      const tabs = await chrome.tabs.query({ currentWindow: true });
      const other = tabs.find(t => t.id !== me.id && t.url === targetUrl);
      if (other) await chrome.tabs.update(other.id, { active: true });
    }, target.url());
    await popup.reload(); // a real popup opens with the page active: this is how auto-run starts
    await dress(text, true);
    await snap();
  };
  const seedPending = req => popup.evaluate(async r => {
    const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.storage.session.set({ pendingRequest: { tabId: t.id, frameId: 0, createdAt: Date.now(), ...r } });
  }, req);
  const scroll = async sel => { await popup.locator(sel).first().scrollIntoViewIfNeeded(); await sleep(900); };

  // Prints each scene's cards so a run can be checked from the log, not only from the video.
  const logCards = async (scene, root = "#results-page") => {
    const rows = await popup.evaluate(sel => [...document.querySelectorAll(`${sel} .card`)].map(c => `${c.querySelector('[data-field="kind"]').textContent} · ${c.querySelector('[data-field="status"]').textContent} · ${c.querySelector('[data-field="title"]').textContent}`), root);
    console.log(`\n[${scene}]\n  ${rows.join("\n  ")}`);
  };
  // First same-origin or CORS-readable image on the checked page, for the right-click image scene.
  const readableImage = async () => popup.evaluate(async () => {
    const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["lib.js", "inspect.js"] });
    const [{ result: ok }] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: async urls => {
      for (const u of urls) {
        try { const r = await fetch(u, { credentials: "include", cache: "force-cache" }); if (r.ok) return u; } catch {}
        try { const r = await fetch(u, { credentials: "omit", cache: "force-cache" }); if (r.ok) return u; } catch {}
      }
      return null;
    }, args: [result.imageCandidates || []] });
    return ok;
  });

  try {
    // 1. First run: the How to use panel.
    await popup.goto(`chrome-extension://${extId}/popup.html`);
    await dress("IsItAI · How to use, shown on first run", false);
    await popup.click("#help-toggle");
    await sleep(3500);
    await scroll("#labels-help"); await sleep(2800);
    await popup.click("#help-dismiss"); await sleep(800);

    // 2. CNET: a real correction note about an AI engine; byline from JSON-LD; Copy summary; Show on page.
    await openPopupOn("https://www.cnet.com/personal-finance/banking/what-is-compound-interest/", "This page · CNET: byline from the page's metadata, and the correction that names an AI engine");
    await settle(); await sleep(3500); await logCards("CNET");
    await caption("Copy summary · every finding with its source, scope and what could not be checked");
    await popup.click("#copy-page"); await sleep(2000);
    await caption("Show on page · outlines the correction note where it sits in the article");
    await popup.locator(".card", { hasText: "Explicit AI-use disclosure" }).getByRole("button", { name: "Show on page" }).click();
    await sleep(700); await snap(); await sleep(1200); await snap(); await sleep(2200);

    // 3. AP earnings story on chron.com: no byline, but a disclosure that the story was machine-generated.
    await openPopupOn("https://www.chron.com/business/article/ollie-s-bargain-outlet-fiscal-q3-earnings-22570207.php", "This page · an AP earnings story: no byline, and 'generated by Automated Insights' quoted from the page");
    await settle(); await sleep(3800); await logCards("chron.com AP");

    // 4. InfoQ: a long human-bylined article with nothing to report, said honestly.
    await openPopupOn("https://www.infoq.com/articles/ai-ml-data-engineering-trends-2026/", "This page · InfoQ: a byline, 34,000 characters checked, and 'Nothing found' is all it claims");
    await settle(); await sleep(3800); await logCards("InfoQ");

    // 5. YouTube: a live Short with a Made with AI label, then Google's Veo 3 video that only carries Auto-dubbed.
    await openPopupOn(SHORT, "This page · a live YouTube Short: 'Made with AI', read from the hidden description", "how-this-was-made-section-view-model, yt-shorts-video-title-view-model");
    await settle(); await retryUntilLoaded(); await snap(); await sleep(3800); await logCards("YouTube Short");
    await openPopupOn("https://www.youtube.com/watch?v=ODyROOW1dCo", "This page · Google's Veo 3 launch video: only 'Auto-dubbed', scoped to audio. The tool does not guess more", "how-this-was-made-section-view-model, ytd-watch-metadata #description");
    await settle(); await retryUntilLoaded(); await snap(); await sleep(3800); await logCards("YouTube Veo 3");

    // 6. Right-click a passage on Daily Maverick: the article's own postscript says the header images were made in Midjourney.
    await openPopupOn("https://www.dailymaverick.co.za/article/2022-09-13-an-ai-generated-image-wins-art-competition-and-causes-uproar/", "Right-click → Check this passage · Daily Maverick: the article's postscript covers its header images only");
    await seedPending({ kind: "passage", selectionText: "A few days later, a screenshot of Allen’s Discord announcement was posted on Twitter", pageUrl: target.url() });
    await popup.reload(); await dress("Right-click → Check this passage · the passage stays 'Nothing found'; the disclosure is scoped to images", true); await snap();
    await settle(); await sleep(3800); await logCards("Daily Maverick passage");
    await scroll(".card:nth-child(3)"); await sleep(2000); await scroll(".card:last-child"); await sleep(2800);

    // 7. Right-click an image: a signed C2PA test file published by the C2PA organisation, then an unsigned AI-made header image.
    const signedUrl = "https://raw.githubusercontent.com/c2pa-org/public-testfiles/main/legacy/1.4/image/jpeg/adobe-20220124-CA.jpg";
    await openPopupOn(signedUrl, "Right-click → Verify this image · a signed test file from the C2PA organisation's public test set");
    await seedPending({ kind: "image", srcUrl: signedUrl, pageUrl: target.url() });
    await popup.reload(); await dress("Right-click → Verify this image · the file is fetched by the page and verified on this device", true); await snap();
    await settle(); await sleep(4000); await logCards("C2PA test file (Adobe)");
    const cameraUrl = "https://raw.githubusercontent.com/c2pa-org/public-testfiles/main/legacy/1.4/image/jpeg/truepic-20230212-camera.jpg";
    await openPopupOn(cameraUrl, "Right-click → Verify this image · a Truepic camera capture from the same test set");
    await seedPending({ kind: "image", srcUrl: cameraUrl, pageUrl: target.url() });
    await popup.reload(); await dress("Right-click → Verify this image · a 2023 Truepic capture that fails today's validation is reported Invalid, not glossed over", true); await snap();
    await settle(); await sleep(4000); await logCards("C2PA test file (Truepic)");
    await openPopupOn("https://www.infoq.com/articles/ai-ml-data-engineering-trends-2026/", "Right-click → Verify this image · an ordinary photo on InfoQ carries no Content Credentials");
    const plainImage = await readableImage();
    if (plainImage) {
      await seedPending({ kind: "image", srcUrl: plainImage, pageUrl: target.url() });
      await popup.reload(); await dress("Right-click → Verify this image · nothing embedded, so a reverse image search is offered (opt-in, address only)", true); await snap();
      await settle(); await sleep(4000); await logCards("InfoQ image");
    } else console.log("\n[InfoQ image] no readable image; scene skipped");

    // 8. Link tab: the same Short by URL.
    await dress("Link · paste a YouTube link; its public page is read without opening a tab", false);
    await popup.click("#tab-link"); await sleep(700);
    await popup.fill("#link-input", SHORT); await sleep(900);
    await popup.click("#check-link"); await settle("#results-link"); await sleep(3500); await logCards("Link", "#results-link");

    // 9. Image tab: real c2pa-rs files.
    await caption("Image · C.jpg from the c2pa-rs test suite: Signature valid, with the recorded steps");
    await popup.click("#tab-image"); await sleep(600);
    await popup.setInputFiles("#image-input", C2PA("C.jpg")); await settle("#results-image"); await sleep(3800); await logCards("Image C.jpg", "#results-image");
    await caption("Image · E-sig-CA.jpg: Invalid signature, so its claims are shown as unverified");
    await popup.setInputFiles("#image-input", C2PA("E-sig-CA.jpg")); await settle("#results-image"); await sleep(3400); await logCards("Image E-sig-CA.jpg", "#results-image");
    await caption("Image · no_manifest.jpg: Nothing found, and absence is never proof");
    await popup.setInputFiles("#image-input", C2PA("no_manifest.jpg")); await settle("#results-image"); await sleep(3200);
    await caption("Everything ran on this device. No scores, no uploads. Evidence and its source, nothing more.");
    await sleep(3000);
  } catch (err) {
    console.error("Walkthrough failed:", err);
    process.exitCode = 1;
  } finally {
    const raw = await popup.video().path();
    await context.close();
    server.close();
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const ffmpeg = findFfmpeg();
    if (ffmpeg) {
      execFileSync(ffmpeg, ["-y", "-loglevel", "error", "-i", raw, "-c:v", "libvpx", "-b:v", "700k", "-crf", "14", "-r", "20", OUT], { stdio: "inherit" });
    } else {
      fs.copyFileSync(raw, OUT);
    }
    console.log(`Wrote ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1024 / 1024).toFixed(1)} MB)`);
  }
})().catch(err => { console.error(err); process.exit(1); });
