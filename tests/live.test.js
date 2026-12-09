// Opt-in canary against live sites. Run with: npm run test:live
// Catches YouTube wording/markup drift and C2PA regressions before users do, and refreshes the
// screenshots used in README "How to use" (docs/screenshots/).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { stageExtension, launch, openPopupFor } = require("./harness");
const lib = require("../extension/lib.js");

const LIVE = process.env.LIVE === "1";
const FIXTURES = "https://raw.githubusercontent.com/contentauth/c2pa-rs/main/sdk/tests/fixtures/";
const SHOTS = path.join(__dirname, "..", "docs", "screenshots");
const SHORT = "https://www.youtube.com/shorts/KoOY36Glshc";
let context, extId;

const readCards = (popup, sel) => popup.evaluate(sel => [...document.querySelectorAll(`${sel} .card`)].map(c => ({
  kind: c.querySelector('[data-field="kind"]').textContent, status: c.querySelector('[data-field="status"]').textContent,
  title: c.querySelector('[data-field="title"]').textContent })), sel);
const settle = async popup => {
  await popup.locator('[aria-busy="true"]').waitFor({ state: "detached", timeout: 60000 });
  await popup.locator('[data-status="loading"]').waitFor({ state: "detached", timeout: 60000 });
};

test.before(async () => { if (LIVE) { fs.mkdirSync(SHOTS, { recursive: true }); ({ context, extId } = await launch(stageExtension(path.resolve(__dirname, "..", "extension")))); } });
test.after(async () => { await context?.close(); });

test("live: a known labelled YouTube Short still yields a Made with AI card", { skip: !LIVE && "set LIVE=1" }, async () => {
  const target = await context.newPage();
  await target.goto(SHORT, { waitUntil: "domcontentloaded" });
  await target.waitForTimeout(5000);
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#check-page"); await settle(popup);
  const cards = await readCards(popup, "#results-page");
  assert.equal(cards[0]?.kind, "Platform disclosure", JSON.stringify(cards));
  assert.equal(cards[0]?.status, "Label found");
  assert.match(cards[0]?.title, /^YouTube label: /);
  await popup.screenshot({ path: path.join(SHOTS, "page-youtube-short.png"), fullPage: true });
  await popup.close(); await target.close();
});

test("live: the Link tab reads the same label from YouTube's page data", { skip: !LIVE && "set LIVE=1" }, async () => {
  const target = await context.newPage(); await target.goto("about:blank");
  const popup = await openPopupFor(context, extId, target).catch(async () => { await target.goto("https://example.com/"); return openPopupFor(context, extId, target); });
  await popup.click("#tab-link");
  await popup.fill("#link-input", SHORT);
  await popup.click("#check-link"); await settle(popup);
  const cards = await readCards(popup, "#results-link");
  const label = cards.find(c => c.title.startsWith("YouTube label:"));
  assert.ok(label, JSON.stringify(cards)); assert.equal(label.status, "Label found");
  await popup.screenshot({ path: path.join(SHOTS, "link-youtube-short.png"), fullPage: true });
  await popup.close(); await target.close();
});

test("live: c2pa-rs fixtures verify as valid, invalid and missing", { skip: !LIVE && "set LIVE=1" }, async () => {
  const files = {};
  for (const name of ["C.jpg", "E-sig-CA.jpg", "no_manifest.jpg"]) {
    const res = await fetch(FIXTURES + name);
    assert.ok(res.ok, `${name}: HTTP ${res.status}`);
    files[name] = Buffer.from(await res.arrayBuffer());
    assert.equal(lib.detectC2PA(new Uint8Array(files[name])).present, name !== "no_manifest.jpg", name);
  }
  const target = await context.newPage(); await target.goto("https://example.com/");
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#tab-image");
  const expect = { "C.jpg": /^(Signature valid|Signer trusted)$/, "E-sig-CA.jpg": /^Invalid$/, "no_manifest.jpg": /^Nothing found$/ };
  for (const [name, re] of Object.entries(expect)) {
    await popup.setInputFiles("#image-input", { name, mimeType: "image/jpeg", buffer: files[name] }); await settle(popup);
    const cards = await readCards(popup, "#results-image");
    assert.match(cards[0]?.status || "", re, `${name}: ${JSON.stringify(cards)}`);
    if (name === "C.jpg") await popup.screenshot({ path: path.join(SHOTS, "image-valid-credentials.png"), fullPage: true });
    if (name === "E-sig-CA.jpg") await popup.screenshot({ path: path.join(SHOTS, "image-invalid-credentials.png"), fullPage: true });
  }
  await popup.close(); await target.close();
});
