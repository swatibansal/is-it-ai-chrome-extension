// Shared e2e harness: serves fixtures, loads the extension into Chromium, exposes the popup.
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { chromium } = require("playwright");

const FIXTURES = path.join(__dirname, "fixtures");

function serveFixtures() {
  return new Promise(resolve => {
    const images = require("./fixtures/images");
    const server = http.createServer((req, res) => {
      const url = req.url.split("?")[0];
      if (url.startsWith("/img/")) {
        const body = url.endsWith("signed.jpg") ? images.jpeg({ withC2PA: true }) : url.endsWith("plain.png") ? images.png() : images.png();
        res.writeHead(200, { "content-type": url.endsWith(".jpg") ? "image/jpeg" : "image/png", "content-length": body.length });
        return res.end(body);
      }
      const file = path.join(FIXTURES, path.basename(url));
      if (!fs.existsSync(file)) { res.writeHead(404); return res.end("not found"); }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(fs.readFileSync(file));
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

// Copy the extension and grant test-only host permissions so executeScript does not
// depend on the activeTab user gesture, which automation cannot produce.
function stageExtension(srcDir) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-ext-"));
  for (const f of fs.readdirSync(srcDir)) fs.cpSync(path.join(srcDir, f), path.join(dir, f), { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  manifest.host_permissions = ["<all_urls>"];
  manifest.permissions = [...new Set([...(manifest.permissions || []), "tabs"])]; // test-only: lets the harness match tabs by URL
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  return dir;
}

async function launch(extDir, extra = {}) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "ce-profile-"));
  const { args: extraArgs = [], ...rest } = extra; // e.g. recordVideo, viewport and --window-size for tools/record-demo.js
  const context = await chromium.launchPersistentContext(userData, {
    channel: "chromium",
    headless: process.env.HEADED ? false : true,
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, ...extraArgs],
    ...rest,
  });
  // Discover the extension id: wait for any extension page or compute from a probe tab.
  let extId = null;
  const probe = await context.newPage();
  await probe.goto("chrome://extensions/");
  extId = await probe.evaluate(async () => {
    const mgr = document.querySelector("extensions-manager");
    const list = mgr?.shadowRoot?.querySelector("extensions-item-list");
    const item = list?.shadowRoot?.querySelector("extensions-item");
    return item?.id || null;
  });
  await probe.close();
  for (const p of context.pages()) if (p.url() === "about:blank") await p.close();
  if (!extId) throw new Error("Could not discover extension id");
  return { context, extId };
}

// Open the popup as a tab, then make `targetPage` the active tab so
// chrome.tabs.query({active:true,currentWindow:true}) resolves to it.
async function openPopupFor(context, extId, targetPage, { keepHelp = false } = {}) {
  const popup = await context.newPage();
  // First-run onboarding would cover the UI in every test; mark it seen unless a test wants it.
  if (!keepHelp) await popup.addInitScript(() => { try { localStorage.setItem("act.seenHowTo", "1"); } catch {} });
  else await popup.addInitScript(() => { try { if (!sessionStorage.getItem("act.test.fresh")) { localStorage.removeItem("act.seenHowTo"); sessionStorage.setItem("act.test.fresh", "1"); } } catch {} });
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await popup.evaluate(async targetUrl => {
    const me = await chrome.tabs.getCurrent();
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const other = tabs.find(t => t.id !== me.id && t.url === targetUrl);
    if (!other) throw new Error(`no tab with url ${targetUrl} among ` + JSON.stringify(tabs.map(t => t.url)));
    await chrome.tabs.update(other.id, { active: true });
  }, targetPage.url());
  return popup;
}

module.exports = { serveFixtures, stageExtension, launch, openPopupFor };
