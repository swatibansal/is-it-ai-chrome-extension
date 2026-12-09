// Records docs/demo/isitai-demo-v2.webm: a captioned walkthrough of every feature, driven through the
// real popup in Chromium against live public pages (CNET, Yahoo Finance, BuzzFeed, LinkedIn, InfoQ,
// YouTube, Daily Maverick, Pixel 10 Pro photos on Wikimedia Commons, the C2PA organisation's public
// test files) plus the c2pa-rs image fixtures. Needs network. Usage: npm run demo (DEMO_OUT=name.webm
// to write elsewhere). The log lists every scene's cards so the run can be checked without the video.
//
// One page is recorded: the popup, centred left, with a caption bar and a panel on the right that
// shows a screenshot of the page being checked (refreshed per scene and after Show on page).
// Playwright's bundled ffmpeg has no editing filters, so transitions are done inside the page: a
// full-screen card fades in before each section, is remounted at document start across the popup's
// navigation (so the reload never flashes), and fades out once the new scene is dressed. The video
// opens with a title card and closes with a summary of what was shown.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { serveFixtures, stageExtension, launch } = require("../tests/harness");

const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "docs", "demo");
const OUT = path.join(OUT_DIR, process.env.DEMO_OUT || "isitai-demo-v2.webm");
const SIZE = { width: 1024, height: 640 };
const SHORT = "https://www.youtube.com/shorts/KoOY36Glshc";
const INFOQ = "https://www.infoq.com/articles/ai-ml-data-engineering-trends-2026/";
const BUZZFEED = "https://www.buzzfeed.com/astoldtobuzzy/the-dolomites-ai-cowritten";
// Originals on Wikimedia Commons keep the camera's Content Credentials: a Pixel 10 Pro temple photo
// (CC BY-SA 4.0, 舟集 Boattoad, 2026-10-18) and "Star Maiden" (CC BY-SA 3.0, Lovetheblahaj), whose
// Pixel signing certificate has since expired.
const PIXEL_VALID = "https://upload.wikimedia.org/wikipedia/commons/8/85/2026_%E9%8A%85%E5%B1%B1%E9%A4%A8%E7%A5%9E%E5%83%8F_03_%E8%99%8E%E7%88%BA%26%E9%A6%99%E7%88%90.jpg";
const PIXEL_EXPIRED = "https://upload.wikimedia.org/wikipedia/commons/e/e8/%22Star_Maiden%22.jpg";
const AUTHOR = "Swati Bansal";
const REPO = "github.com/swatibansal/is-it-ai-chrome-extension";
const C2PA = name => path.join(ROOT, "tests", "fixtures", "c2pa", name);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const CARD_CSS = `
  #demo-card { position: fixed; inset: 0; z-index: 100000; background: #1f2340; color: #fff; display: flex; flex-direction: column;
    align-items: center; justify-content: center; text-align: center; padding: 40px; box-sizing: border-box;
    font: 400 18px/1.5 -apple-system, system-ui, sans-serif; opacity: 0; transition: opacity .45s ease; }
  #demo-card.on { opacity: 1; }
  #demo-card .k { font-size: 13px; letter-spacing: .2em; text-transform: uppercase; color: #9aa3d6; margin-bottom: 18px; }
  #demo-card h1 { font-size: 34px; line-height: 1.2; margin: 0 0 14px; font-weight: 700; max-width: 840px; }
  #demo-card p { margin: 0; max-width: 780px; color: #d5d8ea; }
  #demo-card ul { list-style: none; padding: 0; margin: 26px 0 0; text-align: left; display: grid; grid-template-columns: 1fr 1fr; gap: 12px 40px; max-width: 920px; font-size: 16px; color: #e6e8f4; }
  #demo-card li { padding-left: 26px; text-indent: -26px; }
  #demo-card li::before { content: "✓"; display: inline-block; width: 26px; text-indent: 0; color: #7ee0a6; font-weight: 700; }
  #demo-card .f { margin-top: 28px; font-size: 15px; color: #9aa3d6; }`;

// Builds the card. Shared by the init script (mounted instantly at document start) and cardOn (faded in).
// Must not close over anything: it is serialised into the page.
function mountCard(c, css, instant) {
  let el = document.getElementById("demo-card");
  if (!el) {
    const st = document.createElement("style"); st.textContent = css;
    el = document.createElement("div"); el.id = "demo-card";
    document.documentElement.append(st, el);
  }
  el.replaceChildren();
  const add = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; el.append(n); return n; };
  add("div", "k", c.kicker || "IsItAI");
  add("h1", null, c.title);
  if (c.sub) add("p", null, c.sub);
  if (c.items) { const ul = add("ul"); for (const t of c.items) { const li = document.createElement("li"); li.textContent = t; ul.append(li); } }
  if (c.foot) add("div", "f", c.foot);
  if (instant) { el.style.transition = "none"; el.classList.add("on"); void el.offsetHeight; el.style.transition = ""; }
  else { void el.offsetHeight; el.classList.add("on"); }
}
const mountCardSource = (c, instant) => `(${mountCard.toString()})(${JSON.stringify(c)}, ${JSON.stringify(CARD_CSS)}, ${instant})`;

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
  // Runs at document start on every popup navigation: skips the first-run panel, and remounts the
  // section card (kept in sessionStorage) before the page paints, so navigations never flash.
  await popup.addInitScript(`(() => {
    try { localStorage.setItem("act.seenHowTo", "1"); localStorage.setItem("act.tab", "page"); } catch {}
    const mount = ${mountCard.toString()};
    const tryMount = () => {
      let raw = null; try { raw = sessionStorage.getItem("demoCard"); } catch {}
      if (!raw) return;
      if (!document.documentElement) return setTimeout(tryMount, 0);
      try { mount(JSON.parse(raw), ${JSON.stringify(CARD_CSS)}, true); } catch {}
    };
    tryMount();
  })();`);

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
  const setPanel = (label, src) => popup.evaluate(({ label, src }) => {
    const span = document.querySelector("#demo-page span"); if (span) span.textContent = label;
    const img = document.querySelector("#demo-page img"); if (img) img.src = src;
  }, { label, src });
  const snap = async (label = "The page being checked") => {
    const shot = await target.screenshot({ type: "jpeg", quality: 70 });
    await setPanel(label, `data:image/jpeg;base64,${shot.toString("base64")}`);
  };
  // Image tab scenes: show the dropped file itself, so the viewer sees what was verified.
  const showFile = async file => {
    const mime = /\.png$/i.test(file) ? "image/png" : "image/jpeg";
    await setPanel(`The file being checked · ${path.basename(file)}`, `data:${mime};base64,${fs.readFileSync(file).toString("base64")}`);
  };
  // Transition cards. `section` fades a card in and keeps it in sessionStorage so the next popup
  // navigation remounts it instantly; `reveal` fades it out once the scene is dressed.
  const cardOn = async (c, instant = false) => { await popup.evaluate(mountCardSource(c, instant)); if (!instant) await sleep(520); };
  const section = async (c, hold = 2400) => {
    await popup.evaluate(c => { try { sessionStorage.setItem("demoCard", JSON.stringify(c)); } catch {} }, c);
    await cardOn(c); await sleep(hold);
  };
  const reveal = async () => {
    await popup.evaluate(() => { try { sessionStorage.removeItem("demoCard"); } catch {} const el = document.getElementById("demo-card"); if (el) el.classList.remove("on"); });
    await sleep(520);
    await popup.evaluate(() => document.getElementById("demo-card")?.remove());
  };
  const settle = async (root = "#results-page") => {
    await popup.locator(`${root} [aria-busy="true"], ${root} [data-status="loading"]`).first().waitFor({ state: "detached", timeout: 40000 }).catch(() => {});
    await popup.locator('[aria-busy="true"]').waitFor({ state: "detached", timeout: 40000 }).catch(() => {});
  };
  // YouTube renders the description late; a real user would click Check again, so the demo does too.
  // `expectLabel` also retries when the label section itself has not been rendered yet.
  const retryUntilLoaded = async (tries = 3, expectLabel = false) => {
    for (let i = 0; i < tries; i++) {
      const titles = popup.locator('#results-page .card [data-field="title"]');
      const pending = await titles.filter({ hasText: "has not loaded" }).count()
        + (expectLabel ? await titles.filter({ hasText: /No .How this was made. label/ }).count() : 0);
      if (!pending) return;
      await sleep(4000); await popup.click("#check-page"); await settle();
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
  // Right-click scenes: seed the request the context menu would have stored, reopen the popup, dress it.
  const rightClick = async (req, text) => {
    await seedPending({ ...req, pageUrl: target.url() });
    await popup.reload(); await dress(text, true);
    // For an image on an article page, show the image itself rather than the page; image URLs opened as
    // the page are already what the screenshot shows (and Commons rate-limits repeat original downloads).
    if (req.kind === "image" && req.srcUrl !== target.url()) await setPanel("The image being checked", req.srcUrl);
    else await snap(req.kind === "image" ? "The image being checked" : "The page being checked");
    await reveal();
  };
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
    // 0. Title card, then the How to use panel.
    await popup.goto(`chrome-extension://${extId}/popup.html`);
    await dress("IsItAI · How to use, shown on first run", false);
    await cardOn({ kicker: "Chrome extension", title: "IsItAI", sub: "Shows where evidence of AI use comes from and what it applies to. Bylines, disclosures, platform labels and Content Credentials, read on your device. No scores, no verdicts, no uploads.", foot: `${AUTHOR} · ${REPO} · recorded against live public pages on 2026-12-09` }, true);
    await sleep(4200); await reveal();
    await popup.click("#help-toggle");
    await sleep(3200);
    await scroll("#labels-help"); await sleep(2600);
    await popup.click("#help-dismiss"); await sleep(600);

    // 1. This page: well-known sites.
    await section({ kicker: "1 of 5", title: "This page", sub: "Open the popup on any article. It reads the byline, dates, AI-use disclosures and article images, and says exactly where each finding came from." });
    await openPopupOn("https://www.cnet.com/personal-finance/banking/what-is-compound-interest/", "This page · CNET: byline from the page's metadata, and the correction that names an AI engine");
    await reveal(); await settle(); await sleep(3200); await logCards("CNET");
    await caption("Copy summary · every finding with its source, scope and what could not be checked");
    await popup.click("#copy-page"); await sleep(2000);
    await caption("Show on page · outlines the correction note where it sits in the article");
    await popup.locator(".card", { hasText: "Explicit AI-use disclosure" }).getByRole("button", { name: "Show on page" }).click();
    await sleep(700); await snap(); await sleep(1200); await snap(); await sleep(2200);

    await openPopupOn("https://finance.yahoo.com/news/post-holdings-fiscal-q4-earnings-221705230.html", "This page · Yahoo Finance: an AP earnings story, 'generated by Automated Insights' quoted from the page");
    await settle(); await sleep(3600); await logCards("Yahoo Finance AP");

    await openPopupOn(BUZZFEED, "This page · BuzzFeed: a travel guide 'collaboratively written by Jonah Peretti + Buzzy, our creative AI assistant'");
    await settle(); await sleep(3600); await logCards("BuzzFeed");

    await openPopupOn("https://www.linkedin.com/pulse/linkedins-new-features-top-voices-collaborative-lysgaard-vind-lrujf", "This page · a LinkedIn article: byline and author link from its metadata, and nothing else is claimed");
    await settle(); await sleep(3400); await logCards("LinkedIn Pulse");

    await openPopupOn(INFOQ, "This page · InfoQ: a byline, 34,000 characters checked, and 'Nothing found' is all it claims");
    await settle(); await sleep(3200); await logCards("InfoQ");

    // 2. YouTube: a live Short with a Made with AI label, then Google's Veo 3 video that only carries Auto-dubbed.
    await section({ kicker: "2 of 5", title: "YouTube labels", sub: "The 'How this content was made' section is read from the page, including while it is collapsed. Auto-dubbing is reported as audio only." });
    await openPopupOn(SHORT, "This page · a live YouTube Short: 'Made with AI', read from the hidden description", "how-this-was-made-section-view-model, yt-shorts-video-title-view-model");
    await reveal(); await settle(); await retryUntilLoaded(); await snap(); await sleep(3400); await logCards("YouTube Short");
    await openPopupOn("https://www.youtube.com/watch?v=ODyROOW1dCo", "This page · Google's Veo 3 launch video: only 'Auto-dubbed', scoped to audio. The tool does not guess more", "how-this-was-made-section-view-model, ytd-watch-metadata #description");
    await settle(); await retryUntilLoaded(4, true); await snap(); await sleep(3400); await logCards("YouTube Veo 3");

    // 3. Right-click a passage: BuzzFeed, where the article's disclosure covers the text, then Daily Maverick, where it does not.
    await section({ kicker: "3 of 5", title: "Right-click → Check this passage", sub: "Select text and right-click. The passage is shown beside the byline, the dates and every disclosure on the page, each with the scope it actually covers." });
    await openPopupOn(BUZZFEED, "Right-click → Check this passage · BuzzFeed: the article's own sentence says it was co-written with an AI assistant");
    await rightClick({ kind: "passage", selectionText: "This mountain range in northeastern Italy is pretty mind-blowing with its mix of Italian vibes, breathtaking scenery, and endless adventure" }, "Right-click → Check this passage · the disclosure covers the whole article, so it covers this passage too");
    await settle(); await sleep(3600); await logCards("BuzzFeed passage");
    await scroll(".card:last-child"); await sleep(2200);
    await openPopupOn("https://www.dailymaverick.co.za/article/2022-09-13-an-ai-generated-image-wins-art-competition-and-causes-uproar/", "Right-click → Check this passage · Daily Maverick: the article's postscript covers its header images only");
    await rightClick({ kind: "passage", selectionText: "A few days later, a screenshot of Allen’s Discord announcement was posted on Twitter" }, "Right-click → Check this passage · the passage stays 'Nothing found'; the disclosure is scoped to images");
    await settle(); await sleep(3400); await logCards("Daily Maverick passage");
    await scroll(".card:nth-child(3)"); await sleep(1800); await scroll(".card:last-child"); await sleep(2400);

    // 4. Right-click an image: real Pixel 10 Pro photos on Wikimedia Commons, a C2PA test file on a sandboxed page, then an unsigned photo.
    await section({ kicker: "4 of 5", title: "Right-click → Verify this image", sub: "The actual file is fetched and its Content Credentials are validated on this device. Credentials present, Signature valid, Signer trusted and Invalid are reported separately, with the reason." });
    await openPopupOn(PIXEL_VALID, "Right-click → Verify this image · a Pixel 10 Pro photo on Wikimedia Commons, the original file as uploaded");
    await rightClick({ kind: "image", srcUrl: PIXEL_VALID }, "Right-click → Verify this image · Signature valid, signed by Google LLC: captured with computational photography");
    await settle(); await sleep(4200); await logCards("Commons Pixel 10 Pro photo");
    await openPopupOn(PIXEL_EXPIRED, "Right-click → Verify this image · another Pixel photo on Commons, taken months ago");
    await rightClick({ kind: "image", srcUrl: PIXEL_EXPIRED }, "Right-click → Verify this image · the phone's signing certificate has expired: reported as Invalid, with the reason, not as tampering");
    await settle(); await sleep(4200); await logCards("Commons Pixel photo, expired certificate");
    const signedUrl = "https://raw.githubusercontent.com/c2pa-org/public-testfiles/main/legacy/1.4/image/jpeg/adobe-20220124-CA.jpg";
    await openPopupOn(signedUrl, "Right-click → Verify this image · a signed test file from the C2PA organisation's public test set, on a sandboxed GitHub page");
    await rightClick({ kind: "image", srcUrl: signedUrl }, "Right-click → Verify this image · the page cannot fetch its own file here, so the popup fetches it and verifies it on this device");
    await settle(); await sleep(3600); await logCards("C2PA test file (Adobe)");
    await openPopupOn(INFOQ, "Right-click → Verify this image · an ordinary photo on InfoQ carries no Content Credentials");
    const plainImage = await readableImage();
    if (plainImage) {
      await rightClick({ kind: "image", srcUrl: plainImage }, "Right-click → Verify this image · nothing embedded, so a reverse image search is offered (opt-in, address only)");
      await settle(); await sleep(3600); await logCards("InfoQ image");
    } else console.log("\n[InfoQ image] no readable image; scene skipped");

    // 5. Link and Image tabs.
    await section({ kicker: "5 of 5", title: "Link and Image tabs", sub: "Paste a YouTube link, or drop an image file. Both are checked without opening a tab, and the image never leaves your device." });
    await dress("Link · paste a YouTube link; its public page is read without opening a tab", false);
    await reveal(); await popup.click("#tab-link"); await sleep(400);
    await popup.fill("#link-input", SHORT); await sleep(900);
    await popup.click("#check-link"); await settle("#results-link"); await sleep(3200); await logCards("Link", "#results-link");
    await dress("Image · C.jpg from the c2pa-rs test suite: Signature valid, with the recorded steps", true); await showFile(C2PA("C.jpg"));
    await popup.click("#tab-image"); await sleep(600);
    await popup.setInputFiles("#image-input", C2PA("C.jpg")); await settle("#results-image"); await sleep(3600); await logCards("Image C.jpg", "#results-image");
    await caption("Image · E-sig-CA.jpg: Invalid signature, so its claims are shown as unverified"); await showFile(C2PA("E-sig-CA.jpg"));
    await popup.setInputFiles("#image-input", C2PA("E-sig-CA.jpg")); await settle("#results-image"); await sleep(3200); await logCards("Image E-sig-CA.jpg", "#results-image");
    await caption("Image · no_manifest.jpg: Nothing found, and absence is never proof"); await showFile(C2PA("no_manifest.jpg"));
    await popup.setInputFiles("#image-input", C2PA("no_manifest.jpg")); await settle("#results-image"); await sleep(3000);

    // Closing summary.
    await cardOn({ kicker: "What you saw", title: "Evidence and its source, nothing more", items: [
      "CNET: byline from metadata, AI-engine correction quoted, shown on the page",
      "Yahoo Finance and BuzzFeed: the pages' own AI disclosures, found and quoted",
      "LinkedIn and InfoQ: a byline, and an honest 'Nothing found'",
      "YouTube: 'Made with AI' and 'Auto-dubbed', each with its scope",
      "Passages: shown beside the byline, dates and disclosures that actually cover them",
      "Images: a real Pixel 10 Pro photo verified locally, signed by Google; an expired certificate explained, not hidden",
      "Copy summary and Show on page make every finding checkable and shareable",
      "No scores, no verdicts, no uploads. Absence of evidence is never proof.",
    ], foot: `Everything ran on this device. ${AUTHOR} · ${REPO}` });
    await sleep(9000);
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
