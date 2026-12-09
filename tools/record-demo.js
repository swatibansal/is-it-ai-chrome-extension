// Records docs/demo/isitai-demo.webm: a captioned walkthrough of every feature, driven through the
// real popup in Chromium with the same fixtures and files the test suite uses, plus the live
// YouTube Short that npm run test:live checks. Usage: npm run demo (needs network for the Short).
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
  // Instagram needs a login, so the reel is served from the fixture the e2e suite uses.
  await context.route(/^https:\/\/(www\.)?instagram\.com\/.*/, route =>
    route.fulfill({ status: 200, contentType: "text/html", body: fs.readFileSync(path.join(ROOT, "tests", "fixtures", "instagram-reel-ai-info.html"), "utf8") }));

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
  const openPopupOn = async (url, text) => {
    await target.goto(url, { waitUntil: "domcontentloaded" });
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

  try {
    // 1. First run: the How to use panel.
    await popup.goto(`chrome-extension://${extId}/popup.html`);
    await dress("IsItAI · How to use, shown on first run", false);
    await popup.click("#help-toggle");
    await sleep(3500);
    await scroll("#labels-help"); await sleep(2800);
    await popup.click("#help-dismiss"); await sleep(800);

    // 2. This page: blog with a byline and a disclosure; Copy summary; Show on page.
    await openPopupOn(`${origin}/blog-with-author.html`, "This page · a blog post: byline and AI-use disclosure, found by itself");
    await settle(); await sleep(3200);
    await caption("Copy summary · every finding with its source, scope and what could not be checked");
    await popup.click("#copy-page"); await sleep(2000);
    await caption("Show on page · outlines the byline where it sits on the page");
    await popup.locator(".card", { hasText: "Published byline" }).getByRole("button", { name: "Show on page" }).click();
    await sleep(700); await snap(); await sleep(1200); await snap(); await sleep(2200); // the outline lasts 4 s

    // 3. Blog with images: AI badge and a presence-only credentials card.
    await openPopupOn(`${origin}/blog-with-images.html`, "This page · article images: 'Credentials present, unverified', never 'signed image'");
    await settle(); await sleep(2500); await scroll(".card:last-child"); await sleep(2200);

    // 4. Live YouTube Short with a Made with AI label.
    await openPopupOn(SHORT, "This page · a live YouTube Short: 'Made with AI', read from the hidden description");
    await settle(); await snap(); await sleep(3800);

    // 5. Instagram reel (fixture) with an AI info label.
    await openPopupOn("https://www.instagram.com/reel/aiinfo/", "This page · an Instagram reel: the account and its 'AI info' label");
    await settle(); await sleep(3200);

    // 6. Right-click a passage: footer note covers illustrations only.
    await openPopupOn(`${origin}/blog-footnote-disclosure.html`, "Right-click → Check this passage · an editor's note covers the illustrations only");
    await seedPending({ kind: "passage", selectionText: "Nobody had expected the levee to hold", pageUrl: target.url() });
    await popup.reload(); await dress("Right-click → Check this passage · the passage stays 'Nothing found'; the note is scoped to images", true); await snap();
    await settle(); await sleep(3800); await scroll(".card:nth-child(3)"); await sleep(2000); await scroll(".card:last-child"); await sleep(2800);

    // 7. Right-click an image: no credentials → opt-in reverse search; stub credentials → Invalid.
    await openPopupOn(`${origin}/blog-with-images.html`, "Right-click → Verify this image · nothing embedded, so reverse search is offered (opt-in)");
    await seedPending({ kind: "image", srcUrl: `${origin}/img/plain.png`, pageUrl: target.url() });
    await popup.reload(); await dress("Right-click → Verify this image · nothing embedded, so reverse search is offered (opt-in)", true); await snap();
    await settle(); await sleep(3500);
    await seedPending({ kind: "image", srcUrl: `${origin}/img/signed.jpg`, pageUrl: target.url() });
    await popup.reload(); await dress("Right-click → Verify this image · a broken C2PA container is reported as Invalid", true); await snap();
    await settle(); await sleep(3200);

    // 8. Link tab: the same Short by URL.
    await dress("Link · paste a YouTube link; its public page is read without opening a tab", false);
    await popup.click("#tab-link"); await sleep(700);
    await popup.fill("#link-input", SHORT); await sleep(900);
    await popup.click("#check-link"); await settle("#results-link"); await sleep(3500);

    // 9. Image tab: real c2pa-rs files.
    await caption("Image · C.jpg from the c2pa-rs test suite: Signature valid, with the recorded steps");
    await popup.click("#tab-image"); await sleep(600);
    await popup.setInputFiles("#image-input", C2PA("C.jpg")); await settle("#results-image"); await sleep(3800);
    await caption("Image · E-sig-CA.jpg: Invalid signature, so its claims are shown as unverified");
    await popup.setInputFiles("#image-input", C2PA("E-sig-CA.jpg")); await settle("#results-image"); await sleep(3400);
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
