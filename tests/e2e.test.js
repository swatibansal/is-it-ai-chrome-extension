// End-to-end: loads extension/ into Chromium and drives the real popup.
// Screenshots land in tests/screenshots/ as the Chrome test record.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { serveFixtures, stageExtension, launch, openPopupFor } = require("./harness");
const img = require("./fixtures/images");

const SHOTS = path.join(__dirname, "screenshots");
const BUNDLE_BUILT = fs.existsSync(path.join(__dirname, "..", "extension", "vendor", "c2pa_bg.wasm"));
fs.mkdirSync(SHOTS, { recursive: true });
let server, origin, context, extId, target;

const cards = (popup, sel = "#results-page") => popup.evaluate(sel => [...document.querySelectorAll(`${sel} .card`)].map(c => ({
  kind: c.querySelector('[data-field="kind"]').textContent,
  status: c.querySelector('[data-field="status"]').textContent,
  title: c.querySelector('[data-field="title"]').textContent,
  detail: c.querySelector('[data-field="detail"]').textContent,
  source: c.querySelector('[data-field="source"] a')?.href || c.querySelector('[data-field="source"]').textContent,
  scope: c.querySelector('[data-field="scope"]').textContent,
  actions: [...c.querySelectorAll('[data-field="actions"] button')].map(b => b.textContent),
})), sel);
// Locator waits avoid eval, which the extension's CSP forbids in popup pages.
const settle = async popup => {
  await popup.locator('[aria-busy="true"]').waitFor({ state: "detached" });
  await popup.locator('[data-status="loading"]').waitFor({ state: "detached" });
};
async function shoot(popup, name) { await popup.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); }

async function checkPage(url, name) {
  await target.goto(url);
  const popup = await openPopupFor(context, extId, target);
  try {
  await popup.click("#check-page");
  await settle(popup);
  await shoot(popup, name);
  return await popup.evaluate(() => [...document.querySelectorAll("#results-page .card")].map(c => ({
    kind: c.querySelector('[data-field="kind"]').textContent,
    status: c.querySelector('[data-field="status"]').textContent,
    title: c.querySelector('[data-field="title"]').textContent,
    detail: c.querySelector('[data-field="detail"]').textContent,
    source: c.querySelector('[data-field="source"] a')?.href || c.querySelector('[data-field="source"]').textContent,
    scope: c.querySelector('[data-field="scope"]').textContent,
    actions: [...c.querySelectorAll('[data-field="actions"] button')].map(b => b.textContent),
  })));
  } finally { await popup.close(); }
}

test.before(async () => {
  ({ server, origin } = await serveFixtures());
  const extDir = stageExtension(path.resolve(__dirname, "..", "extension"));
  ({ context, extId } = await launch(extDir));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.route(/^https:\/\/(www\.)?youtube\.com\/.*/, (route, req) => {
    const u = req.url();
    const fx = u.includes("/shorts/") ? "youtube-shorts.html" : u.includes("nodisc") ? "youtube-no-disclosure.html"
      : u.includes("dubbed") ? "youtube-autodubbed.html" : u.includes("legacy") ? "youtube-legacy-label.html"
      : u.includes("spanish") ? "youtube-es.html"
      : u.includes("linkai") ? "youtube-watch-ai.html" : u.includes("linkdub") ? "youtube-watch-dubbed.html"
      : u.includes("linknone") ? "youtube-watch-none.html" : u.includes("consent0") ? "youtube-consent.html" : "youtube-with-disclosure.html";
    route.fulfill({ status: 200, contentType: "text/html", body: fs.readFileSync(path.join(__dirname, "fixtures", fx), "utf8") });
  });
  // Social platforms are served from fixtures too; the real sites need a login.
  await context.route(/^https:\/\/(www\.)?(instagram\.com|tiktok\.com|x\.com)\/.*/, (route, req) => {
    const u = req.url();
    const fx = u.includes("instagram.com/reel/aiinfo") ? "instagram-reel-ai-info.html" : u.includes("instagram.com/reel/plain") ? "instagram-reel-none.html"
      : u.includes("instagram.com/") ? "instagram-login-wall.html" : u.includes("tiktok.com/") ? "tiktok-video-creator-label.html" : "x-post.html";
    route.fulfill({ status: 200, contentType: "text/html", body: fs.readFileSync(path.join(__dirname, "fixtures", fx), "utf8") });
  });
  target = await context.newPage();
});
test.after(async () => { await context?.close(); server?.close(); });

test("blog with author evidence and a disclosure", async () => {
  const r = await checkPage(`${origin}/blog-with-author.html`, "page-blog-with-author");
  assert.equal(r.length, 2);
  assert.equal(r[0].kind, "Attribution"); assert.equal(r[0].status, "Byline found");
  assert.match(r[0].title, /Jane Writer/); assert.equal(r[0].source, "https://example.com/people/jane");
  assert.match(r[0].detail, /rel=author/);
  assert.equal(r[1].kind, "Platform disclosure"); assert.equal(r[1].status, "Disclosure found");
  assert.match(r[1].detail, /Drafted with help from an AI assistant/);
  assert.equal(r[1].source, `${origin}/blog-with-author.html`);
  assert.match(r[1].scope, /whole article/i);
});

test("blog with JSON-LD author only and a self-describing disclosure", async () => {
  const r = await checkPage(`${origin}/blog-jsonld-only.html`, "page-blog-jsonld");
  assert.match(r[0].title, /Sam Reporter/); assert.match(r[0].detail, /JSON-LD NewsArticle/);
  assert.equal(r[0].source, "https://example.org/staff/sam");
  assert.equal(r[1].status, "Disclosure found"); assert.match(r[1].detail, /generated using AI/);
});

test("blog without author evidence or disclosure", async () => {
  const r = await checkPage(`${origin}/blog-no-author.html`, "page-blog-no-author");
  assert.equal(r[0].kind, "Attribution"); assert.equal(r[0].status, "Nothing found"); assert.match(r[0].title, /Authorship unknown/);
  assert.equal(r[1].kind, "Unknown"); assert.equal(r[1].status, "Nothing found");
  assert.match(r[1].detail, /not evidence of human-only authorship/);
});

test("blog with article images: credentials found in one image, AI badge beside byline", async () => {
  await target.goto(`${origin}/blog-with-images.html`);
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#check-page"); await settle(popup);
  await shoot(popup, "page-blog-images");
  const r = await cards(popup, "#results-page");
  assert.equal(r[0].kind, "Attribution"); assert.match(r[0].title, /Pat Photographer/);
  assert.equal(r[1].kind, "Platform disclosure"); assert.match(r[1].title, /AI badge/); assert.match(r[1].detail, /produced with AI assistance/);
  assert.equal(r[2].kind, "Unknown"); assert.equal(r[2].status, "Nothing found");
  const signed = r.find(c => c.title.includes("Content Credentials embedded in an article image"));
  assert.ok(signed, "signed image card"); assert.equal(signed.status, "Credentials present, unverified"); assert.equal(signed.source, `${origin}/img/signed.jpg`);
  assert.equal(r.filter(c => c.kind === "Signed provenance").length, 1, "only the signed image gets a card; the tiny icon is skipped");
  assert.match(await popup.textContent("#summary-page-text"), /Credentials present, unverified/);
  assert.doesNotMatch(await popup.textContent("#summary-page-text"), /Signed image/, "presence-only hits are never called signed");
  await popup.close();
});

test("cards carry Show on page for findings that exist on the page", async () => {
  const r = await checkPage(`${origin}/blog-with-images.html`, "page-blog-images-anchors");
  assert.ok(r[0].actions.includes("Show on page"), "byline card");
  assert.ok(r[1].actions.includes("Show on page"), "AI badge card");
  const signed = r.find(c => c.title.includes("Content Credentials embedded in an article image"));
  assert.ok(signed.actions.includes("Show on page"), "image card");
  const missing = r.find(c => c.title.startsWith("No explicit AI-use disclosure"));
  assert.ok(!missing.actions.includes("Show on page"), "nothing to show for an absence");
});

test("Show on page scrolls to the finding and outlines it briefly; unknown anchors report not visible", async () => {
  await target.goto(`${origin}/blog-with-images.html`);
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#check-page"); await settle(popup);
  await popup.locator("#results-page .card", { hasText: "Pat Photographer" }).getByRole("button", { name: "Show on page" }).click();
  await target.locator("#isitai-highlight").waitFor({ state: "visible" });
  await target.locator("#isitai-highlight").waitFor({ state: "detached", timeout: 7000 });
  const miss = await popup.evaluate(async () => {
    const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: self.IsItAI.highlightOnPage, args: [{ type: "text", text: "this text is not on the page" }] });
    return result;
  });
  assert.deepEqual(miss, { found: false });
  await popup.close();
});

test("blog whose rel=author link says 'See full bio' falls back to the JSON-LD author; correction note is a disclosure", async () => {
  const r = await checkPage(`${origin}/blog-generic-author-link.html`, "page-blog-generic-author-link");
  assert.equal(r[0].kind, "Attribution"); assert.match(r[0].title, /Liliana Hall/); assert.match(r[0].detail, /JSON-LD NewsArticle/);
  assert.equal(r[0].source, "https://example.com/profiles/lhall/");
  const disc = r.find(c => c.kind === "Platform disclosure");
  assert.ok(disc, JSON.stringify(r)); assert.match(disc.detail, /assisted by an AI engine/);
});

test("LinkedIn Pulse article is read as an article: byline from JSON-LD, not a social-post check", async () => {
  const html = fs.readFileSync(path.join(__dirname, "fixtures", "linkedin-pulse.html"), "utf8");
  await context.route("https://www.linkedin.com/pulse/collaborative-articles-treasure-trove-abcde", route => route.fulfill({ status: 200, contentType: "text/html", body: html }));
  const r = await checkPage("https://www.linkedin.com/pulse/collaborative-articles-treasure-trove-abcde", "page-linkedin-pulse");
  assert.equal(r[0].kind, "Attribution"); assert.match(r[0].title, /Frederik S\. Lysgaard Vind/); assert.equal(r[0].source, "https://dk.linkedin.com/in/frederikvind");
  assert.ok(!r.some(c => /LinkedIn AI label/.test(c.title)), JSON.stringify(r));
  assert.ok(r.some(c => c.kind === "Unknown" && c.status === "Nothing found" && /disclosure/.test(c.title)), JSON.stringify(r));
});

test("blog co-written with an AI assistant: the self-describing sentence is a disclosure", async () => {
  const r = await checkPage(`${origin}/blog-cowritten.html`, "page-blog-cowritten");
  assert.equal(r[0].kind, "Attribution"); assert.match(r[0].title, /As Told to Buzzy/);
  const disc = r.find(c => c.kind === "Platform disclosure");
  assert.ok(disc, JSON.stringify(r)); assert.match(disc.detail, /collaboratively written by Jonah Peretti \+ Buzzy/);
});

test("blog with a generic staff byline and almost no readable text", async () => {
  const r = await checkPage(`${origin}/blog-staff-byline.html`, "page-blog-staff");
  assert.equal(r[0].kind, "Attribution"); assert.equal(r[0].status, "Weak byline"); assert.match(r[0].detail, /generic byline/);
  assert.equal(r[1].status, "Could not check"); assert.match(r[1].title, /characters of this page were readable/);
});

test("YouTube watch page with a Made with AI label in the collapsed description", async () => {
  const r = await checkPage("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "page-youtube-disclosure");
  assert.equal(r.length, 1);
  assert.equal(r[0].kind, "Platform disclosure"); assert.equal(r[0].status, "Label found");
  assert.equal(r[0].title, "YouTube label: Made with AI");
  assert.match(r[0].detail, /Sounds or visuals were altered or fully generated/);
  assert.equal(r[0].source, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.match(r[0].scope, /whole video/i);
});

test("YouTube Shorts page with the label in the hidden description panel", async () => {
  const r = await checkPage("https://www.youtube.com/shorts/abcdefghijk", "page-youtube-shorts");
  assert.equal(r[0].title, "YouTube label: Made with AI"); assert.equal(r[0].status, "Label found");
  assert.equal(r[0].source, "https://www.youtube.com/shorts/abcdefghijk"); assert.match(r[0].scope, /whole Short/i);
});

test("YouTube auto-dubbed entry is scoped to dubbed audio, not the video", async () => {
  const r = await checkPage("https://www.youtube.com/watch?v=dubbed00000", "page-youtube-dubbed");
  assert.equal(r.length, 1, "duplicate rendered sections collapse to one card");
  assert.equal(r[0].title, "YouTube label: Auto-dubbed"); assert.equal(r[0].status, "Label found");
  assert.match(r[0].scope, /Audio tracks in some languages only/);
});

test("YouTube legacy visible marker still counts", async () => {
  const r = await checkPage("https://www.youtube.com/watch?v=legacy00000", "page-youtube-legacy");
  assert.equal(r[0].status, "Label found"); assert.match(r[0].detail, /Altered or synthetic content/);
});

test("YouTube page with no label anywhere in the description", async () => {
  const r = await checkPage("https://www.youtube.com/watch?v=nodisc00000", "page-youtube-none");
  assert.equal(r[0].kind, "Unknown"); assert.equal(r[0].status, "Nothing found");
  assert.match(r[0].title, /No “How this was made” label/); assert.match(r[0].detail, /including in the collapsed part/);
});

test("Instagram reel with an AI info label: account from the post header, label and sheet quoted", async () => {
  const r = await checkPage("https://www.instagram.com/reel/aiinfo12345/", "page-instagram-ai-info");
  assert.equal(r[0].kind, "Attribution"); assert.match(r[0].title, /Instagram account: @rajphotoeditingmuchmore/);
  assert.equal(r[0].source, "https://www.instagram.com/rajphotoeditingmuchmore/");
  assert.equal(r[1].kind, "Platform disclosure"); assert.equal(r[1].status, "Label found"); assert.equal(r[1].title, "Instagram label: AI info");
  assert.match(r[1].detail, /labeled this content as made with AI/); assert.match(r[1].scope, /This reel/);
});

test("Instagram reel without a label says where the label would be and offers a diagnostic", async () => {
  const r = await checkPage("https://www.instagram.com/reel/plain123456/", "page-instagram-none");
  assert.match(r[0].title, /@palakarrora1995/);
  assert.equal(r[1].status, "Nothing found"); assert.match(r[1].title, /No Instagram AI label/); assert.match(r[1].detail, /beside the username/);
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#check-page"); await settle(popup);
  const actions = (await cards(popup, "#results-page"))[1].actions;
  assert.deepEqual(actions, ["Copy page diagnostic"]);
  await popup.click('#results-page .card:nth-child(2) [data-field="actions"] button');
  await popup.waitForTimeout(500);
  assert.match(await popup.textContent('#results-page .card:nth-child(2) [data-field="actions"] button'), /Diagnostic copied|Could not copy/);
  await popup.close();
});

test("Instagram login wall is reported instead of a false negative", async () => {
  const r = await checkPage("https://www.instagram.com/reel/wall1234567/", "page-instagram-wall");
  assert.equal(r.length, 1); assert.equal(r[0].status, "Could not check"); assert.match(r[0].title, /login screen/);
});

test("TikTok video with a creator label: handle from the URL, label read from the page", async () => {
  const r = await checkPage("https://www.tiktok.com/@fruitdrama/video/7300000000000000000", "page-tiktok-label");
  assert.match(r[0].title, /TikTok account: @fruitdrama/); assert.equal(r[0].source, "https://www.tiktok.com/@fruitdrama");
  assert.equal(r[1].title, "TikTok label: Creator labeled as AI-generated"); assert.equal(r[1].status, "Label found"); assert.match(r[1].scope, /This video/);
});

test("X post: account from the URL, no label system, creator's caption disclosure still found", async () => {
  const r = await checkPage("https://x.com/someone/status/1234567890", "page-x-post");
  assert.match(r[0].title, /X account: Some One \(@someone\)|X account: @someone/);
  assert.equal(r[1].status, "No label system"); assert.match(r[1].detail, /does not label/);
  assert.equal(r[2].title, "Creator's disclosure in the caption"); assert.match(r[2].detail, /generated with Sora/);
});

test("restricted browser page is explained, not swallowed", async () => {
  const r = await checkPage("chrome://version/", "page-restricted");
  assert.equal(r[0].status, "Could not check"); assert.match(r[0].detail, /does not let extensions read this page/);
});

test("YouTube label in another locale is recognised through the help link", async () => {
  const r = await checkPage("https://www.youtube.com/watch?v=spanish0000", "page-youtube-es");
  assert.equal(r.length, 1); assert.equal(r[0].status, "Label found");
  assert.equal(r[0].title, "YouTube label: Hecho con IA"); assert.match(r[0].scope, /whole video/i);
});

test("link tab: YouTube links are fetched and their labels read without opening a tab", async () => {
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#tab-link");
  const check = async url => { await popup.fill("#link-input", url); await popup.click("#check-link"); await settle(popup); return cards(popup, "#results-link"); };
  let r = await check("https://youtu.be/linkai00000?si=x");
  assert.equal(r[0].kind, "Attribution"); assert.match(r[0].title, /^Video: AI fruit videos/);
  assert.equal(r[1].title, "YouTube label: Made with AI"); assert.equal(r[1].status, "Label found"); assert.match(r[1].scope, /whole video/i);
  assert.ok(r[1].actions.includes("Open video"), JSON.stringify(r[1].actions));
  await shoot(popup, "link-youtube-made-with-ai");
  r = await check("https://www.youtube.com/shorts/linkdub0000");
  assert.equal(r[1].title, "YouTube label: Auto-dubbed"); assert.match(r[1].scope, /Audio tracks/);
  r = await check("https://www.youtube.com/watch?v=linknone000");
  assert.equal(r[1].kind, "Unknown"); assert.equal(r[1].status, "Nothing found"); assert.match(r[1].title, /No “How this was made” label/);
  r = await check("https://www.youtube.com/watch?v=consent0000");
  assert.equal(r[0].status, "Could not check"); assert.match(r[0].title, /did not return the video page/); assert.deepEqual(r[0].actions, ["Open video in a new tab"]);
  r = await check("https://example.com/post");
  assert.match(r[0].title, /Only YouTube links/); assert.deepEqual(r[0].actions, ["Open in a new tab"]);
  r = await check("just some words");
  assert.match(r[0].title, /not a web link/);
  await popup.fill("#link-input", "");
  await popup.press("#link-input", "Enter");
  r = await cards(popup, "#results-link"); assert.match(r[0].title, /Nothing to check/);
  await popup.close();
});

test("image: embedded credentials, missing credentials, unknown format", async () => {
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#tab-image");
  const upload = (name, buffer) => popup.setInputFiles("#image-input", { name, mimeType: "application/octet-stream", buffer });
  // The synthetic JPEG carries a stub JUMBF box: presence detection sees it, but the real verifier
  // (when built) cannot parse a manifest from it and must say so rather than "present, unverified".
  await upload("signed.jpg", img.jpeg({ withC2PA: true })); await settle(popup);
  let r = await cards(popup, "#results-image");
  if (BUNDLE_BUILT) {
    assert.equal(r[0].status, "Invalid"); assert.match(r[0].title, /container is unreadable/); assert.match(r[0].detail, /JPEG APP11/);
  } else {
    assert.equal(r[0].kind, "Signed provenance"); assert.equal(r[0].status, "Credentials present, unverified"); assert.match(r[0].detail, /JPEG APP11/);
  }
  assert.deepEqual(r[0].actions, []);
  assert.match(r[1].detail, /does not upload your file/); assert.deepEqual(r[1].actions, ["Open Content Credentials Verify"]);
  assert.equal(r[1].status, "Hand-off");
  await shoot(popup, "image-credentials-present");
  await upload("plain.png", img.png()); await settle(popup);
  r = await cards(popup, "#results-image");
  assert.equal(r[0].kind, "Unknown"); assert.equal(r[0].status, "Nothing found"); assert.match(r[0].title, /No Content Credentials/);
  assert.deepEqual(r[0].actions, [], "local file: no reverse search");
  await shoot(popup, "image-credentials-missing");
  await upload("notes.txt", Buffer.from("hello")); await settle(popup);
  r = await cards(popup, "#results-image");
  assert.equal(r[0].status, "Could not check"); assert.match(r[0].title, /Unrecognised image format/);
  const [opened] = await Promise.all([context.waitForEvent("page"), popup.click('#results-image [data-field="actions"] button')]);
  // Tabs opened via chrome.tabs.create bypass Playwright routing, so this hits the real site.
  await opened.waitForLoadState();
  assert.match(opened.url(), /^https:\/\/verify\.contentauthenticity\.org\//);
  await opened.close();
  await popup.close();
});

test("image: real C2PA files are verified locally (valid, invalid, none)", { skip: !BUNDLE_BUILT && "run npm run build:c2pa first" }, async () => {
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#tab-image");
  const fx = name => ({ name, mimeType: "image/jpeg", buffer: fs.readFileSync(path.join(__dirname, "fixtures", "c2pa", name)) });
  await popup.setInputFiles("#image-input", fx("C.jpg")); await settle(popup);
  let r = await cards(popup, "#results-image");
  assert.equal(r[0].kind, "Signed provenance"); assert.match(r[0].status, /^(Signature valid|Signer trusted)$/); assert.match(r[0].title, /signed by/);
  assert.ok(r.some(c => /Recorded creation and editing steps|recorded generative AI use/.test(c.title)), JSON.stringify(r));
  await shoot(popup, "image-verified-valid");
  await popup.setInputFiles("#image-input", fx("E-sig-CA.jpg")); await settle(popup);
  r = await cards(popup, "#results-image");
  assert.equal(r[0].status, "Invalid"); assert.match(r[0].title, /invalid/);
  await shoot(popup, "image-verified-invalid");
  await popup.setInputFiles("#image-input", fx("no_manifest.jpg")); await settle(popup);
  r = await cards(popup, "#results-image");
  assert.equal(r[0].status, "Nothing found"); assert.match(r[0].title, /No Content Credentials/);
  await popup.close();
});

test("right-click image: no credentials offers opt-in reverse search; stub credentials are reported; cross-site is Could not check", async () => {
  await context.route("https://blocked.example/**", route => route.abort());
  await target.goto(`${origin}/blog-with-images.html`);
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#tab-page");
  await seedPending(popup, { kind: "image", srcUrl: `${origin}/img/plain.png`, pageUrl: target.url() });
  await popup.reload(); await settle(popup);
  let r = await cards(popup, "#results-page");
  assert.equal(r[0].kind, "Unknown"); assert.equal(r[0].status, "Nothing found"); assert.match(r[0].title, /No Content Credentials/);
  assert.equal(r[0].source, `${origin}/img/plain.png`);
  assert.equal(await popup.textContent("#summary-page-text"), "No Content Credentials in this image", "hand-off card does not read as an unavailable check");
  assert.deepEqual(r[0].actions, ["Search with Google Lens", "Search with TinEye"]);
  assert.match(r[0].detail, /third-party site with this image's address/);
  await shoot(popup, "image-rightclick-missing");

  await seedPending(popup, { kind: "image", srcUrl: `${origin}/img/signed.jpg`, pageUrl: target.url() });
  await popup.reload(); await settle(popup);
  r = await cards(popup, "#results-page");
  if (BUNDLE_BUILT) { assert.equal(r[0].status, "Invalid"); assert.match(r[0].title, /container is unreadable/); }
  else { assert.equal(r[0].status, "Credentials present, unverified"); }
  assert.equal(r[0].source, `${origin}/img/signed.jpg`);
  assert.deepEqual(r[0].actions, [], "no reverse search when credentials are present");

  await seedPending(popup, { kind: "image", srcUrl: "https://blocked.example/pic.jpg", pageUrl: target.url() });
  await popup.reload(); await settle(popup);
  r = await cards(popup, "#results-page");
  assert.equal(r[0].status, "Could not check"); assert.match(r[0].title, /image host did not allow/);
  assert.match(r[0].detail, /use the Image tab/);
  assert.deepEqual(r[0].actions, []);
  await shoot(popup, "image-rightclick-crosssite");
  await popup.close();
});

test("first run shows How to use; dismissing it is remembered; help reopens from header and footer", async () => {
  const popup = await openPopupFor(context, extId, target, { keepHelp: true });
  assert.equal(await popup.isVisible("#howto"), true, "How to use shows on first run");
  assert.match(await popup.textContent("#howto"), /This page.*Link.*Image/s);
  assert.ok((await popup.locator('#howto a[href*="youtube.com/shorts/KoOY36Glshc"]').count()) === 1, "example link present");
  await popup.click("#help-dismiss");
  assert.equal(await popup.isHidden("#howto"), true);
  await popup.reload();
  assert.equal(await popup.isHidden("#howto"), true, "dismissal remembered");
  await popup.click("#help-toggle");
  assert.equal(await popup.isVisible("#howto"), true);
  assert.equal(await popup.getAttribute("#help-toggle", "aria-expanded"), "true");
  await popup.click("#help-toggle");
  await popup.click("#help-footer");
  assert.equal(await popup.isVisible("#howto"), true);
  await shoot(popup, "popup-howto");
  await popup.close();
});

test("auto-run: the page check starts by itself when the popup opens on a checkable tab", async () => {
  await target.goto(`${origin}/blog-with-author.html`);
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#tab-page"); // auto-run only applies to the remembered Page tab
  // The harness opens the popup as a tab, so on first load the active tab is the popup itself and
  // nothing runs. A reload now happens with the fixture active, which is how a real popup opens.
  await popup.reload();
  await settle(popup);
  const r = await cards(popup, "#results-page");
  assert.equal(r.length, 2, "results appeared without clicking");
  assert.match(r[0].title, /Jane Writer/);
  assert.equal(await popup.textContent("#check-page"), "Check again");
  assert.equal(await popup.isVisible("#summary-page"), true);
  assert.match(await popup.textContent("#summary-page-text"), /Byline: Jane Writer · AI-use disclosure/);
  assert.ok(r[0].actions.includes("Why a byline isn't proof"));
  const badge = await popup.evaluate(async () => { const [t] = await chrome.tabs.query({ active: true, currentWindow: true }); return chrome.action.getBadgeText({ tabId: t.id }); });
  assert.equal(badge, "AI");
  await popup.click("#copy-page");
  assert.match(await popup.textContent("#copy-page"), /Copied|Copy failed/);
  const copied = await popup.evaluate(() => navigator.clipboard.readText());
  assert.ok(copied.includes("Found\n- Byline found · Published byline: Jane Writer"), copied);
  assert.ok(copied.includes("Absence of evidence"), copied);
  assert.ok(copied.includes(`${origin}/blog-with-author.html`), "page URL is in the report");
  await shoot(popup, "popup-autorun-summary");
  await popup.close();
});

test("auto-run skips restricted tabs and leaves the manual button", async () => {
  await target.goto("chrome://version/");
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#tab-page");
  await popup.reload();
  await popup.waitForTimeout(600);
  assert.equal((await cards(popup, "#results-page")).length, 0);
  assert.equal(await popup.textContent("#check-page"), "Check this page");
  await popup.close();
});

// Right-click entries cannot be clicked by Playwright; the background stores a pendingRequest in
// chrome.storage.session, so tests seed that key and reload the popup exactly as a real click would.
async function seedPending(popup, request) {
  await popup.evaluate(async req => {
    const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.storage.session.set({ pendingRequest: { tabId: t.id, frameId: 0, createdAt: Date.now(), ...req } });
  }, request);
}

test("pending request with no handler falls through to the normal page check and is cleared", async () => {
  await target.goto(`${origin}/blog-with-author.html`);
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#tab-page");
  await seedPending(popup, { kind: "nonexistent" });
  await popup.reload();
  await settle(popup);
  const r = await cards(popup, "#results-page");
  assert.match(r[0].title, /Jane Writer/, "auto-run still happened");
  const left = await popup.evaluate(() => chrome.storage.session.get("pendingRequest"));
  assert.deepEqual(left, {}, "the request was consumed");
  await popup.close();
});

test("stale pending request is ignored", async () => {
  await target.goto(`${origin}/blog-with-author.html`);
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#tab-page");
  await seedPending(popup, { kind: "passage", selectionText: "x", createdAt: Date.now() - 120_000 });
  await popup.reload();
  await settle(popup);
  const r = await cards(popup, "#results-page");
  assert.match(r[0].title, /Jane Writer/);
  assert.deepEqual(await popup.evaluate(() => chrome.storage.session.get("pendingRequest")), {});
  await popup.close();
});

test("right-click image on a sandboxed page: the page cannot fetch, the popup falls back and verifies", async () => {
  // raw.githubusercontent.com style: a CSP sandbox makes the page's origin opaque, so its own fetch fails.
  await context.route("https://sandboxed.example/page.html", route => route.fulfill({ status: 200, contentType: "text/html",
    headers: { "content-security-policy": "default-src 'none'; img-src https://sandboxed.example; style-src 'unsafe-inline'; sandbox" },
    body: '<img src="https://sandboxed.example/signed.jpg" width="300" height="200" alt="">' }));
  await context.route("https://sandboxed.example/signed.jpg", route => route.fulfill({ status: 200, contentType: "image/jpeg", body: img.jpeg({ withC2PA: true }) }));
  await target.goto("https://sandboxed.example/page.html");
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#tab-page");
  await seedPending(popup, { kind: "image", srcUrl: "https://sandboxed.example/signed.jpg", pageUrl: target.url() });
  await popup.reload(); await settle(popup);
  const r = await cards(popup, "#results-page");
  if (BUNDLE_BUILT) { assert.equal(r[0].status, "Invalid"); assert.match(r[0].title, /container is unreadable/); }
  else { assert.equal(r[0].status, "Credentials present, unverified"); }
  assert.equal(r[0].source, "https://sandboxed.example/signed.jpg");
  await popup.close();
});

test("tabs are keyboard accessible and remembered", async () => {
  const popup = await openPopupFor(context, extId, target);
  await popup.focus("#tab-page");
  await popup.keyboard.press("ArrowRight");
  assert.equal(await popup.getAttribute("#tab-link", "aria-selected"), "true");
  assert.equal(await popup.isHidden("#panel-page"), true);
  await popup.keyboard.press("Home");
  assert.equal(await popup.getAttribute("#tab-page", "aria-selected"), "true");
  await popup.keyboard.press("End");
  assert.equal(await popup.getAttribute("#tab-image", "aria-selected"), "true");
  await popup.reload();
  assert.equal(await popup.getAttribute("#tab-image", "aria-selected"), "true");
  await popup.click("#tab-page");
  await shoot(popup, "popup-initial");
  await popup.emulateMedia({ colorScheme: "dark" });
  await shoot(popup, "popup-initial-dark");
  await popup.close();
});

// ---- Passage workflow (right-click "Check this passage with IsItAI") ---------------------------
const sourceLabel = (popup, nth) => popup.textContent(`#results-page .card:nth-child(${nth}) [data-field='source']`);

test("passage check: footer disclosure covers illustrations only, passage stays unknown, dates shown", async () => {
  await target.goto(`${origin}/blog-footnote-disclosure.html`);
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#tab-page");
  await seedPending(popup, { kind: "passage", selectionText: "Nobody had expected the levee to hold", pageUrl: target.url() });
  await popup.reload(); await settle(popup);
  await shoot(popup, "passage-footnote-scope");
  const r = await cards(popup, "#results-page");
  assert.equal(await popup.textContent("#results-page .card:first-child [data-field='title']"), "Selected passage");
  assert.equal(r[0].kind, "Unknown"); assert.equal(r[0].status, "Nothing found");
  assert.match(r[0].detail, /Nobody had expected the levee to hold/); assert.match(r[0].detail, /covers images in this article only, not the text/i);
  assert.equal(r[0].scope, "The selected passage");
  assert.equal(r[1].kind, "Attribution"); assert.match(r[1].title, /Sam Scribe/);
  assert.equal(r[2].status, "Dates found"); assert.equal(r[2].title, "Published 2025-03-04, updated 2025-03-09");
  assert.match(await sourceLabel(popup, 3), /JSON-LD/); assert.equal(r[2].source, `${origin}/blog-footnote-disclosure.html`);
  const note = r.find(c => c.title.startsWith("Explicit AI-use disclosure in an editor's note"));
  assert.ok(note, JSON.stringify(r)); assert.equal(note.status, "Disclosure found"); assert.equal(note.scope, "Images in this article only");
  assert.match(note.detail, /Illustrations for this article were generated with Midjourney/);
  const body = r.find(c => c.title.startsWith("No explicit AI-use disclosure in the article text"));
  assert.match(await popup.textContent("#summary-page-text"), /AI-use disclosure \(images in this article only\)/, "the one-liner keeps the narrow scope");
  assert.ok(body, "the body check still reports nothing found in the text");
  assert.match(body.detail, /not evidence of human-only authorship/);
  assert.equal(await popup.textContent("#check-page"), "Check again");
  await popup.close();
});

test("passage check: whole-text disclosure covers the passage; dates from meta tags", async () => {
  await target.goto(`${origin}/blog-passage-dates.html`);
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#tab-page");
  await seedPending(popup, { kind: "passage", selectionText: "Energy shares led the decline", pageUrl: target.url() });
  await popup.reload(); await settle(popup);
  await shoot(popup, "passage-covered");
  const r = await cards(popup, "#results-page");
  assert.equal(r[0].kind, "Platform disclosure"); assert.equal(r[0].status, "Disclosure found");
  assert.equal(r[0].title, "The article's disclosure covers this passage");
  assert.match(r[0].detail, /Energy shares led the decline/); assert.match(r[0].detail, /drafted with AI/);
  assert.equal(r[0].scope, "The selected passage, as part of this article's text");
  assert.match(r[1].title, /Dana Drafts/);
  assert.equal(r[2].title, "Published 2024-11-02, updated 2024-11-05"); assert.match(await sourceLabel(popup, 3), /article meta tags/);
  const body = r.find(c => c.title === "Explicit AI-use disclosure in the article text");
  assert.ok(body, JSON.stringify(r)); assert.equal(body.scope, "This article's text");
  assert.equal(r.filter(c => c.detail.includes("drafted with AI")).length, 2, "the in-text disclosure block is not repeated as a note");
  await popup.close();
});

test("passage check on a page with no dates reports Dates not found", async () => {
  await target.goto(`${origin}/blog-with-author.html`);
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#tab-page");
  await seedPending(popup, { kind: "passage", selectionText: "anything", pageUrl: target.url() });
  await popup.reload(); await settle(popup);
  const r = await cards(popup, "#results-page");
  const dates = r.find(c => c.status === "Dates not found");
  assert.ok(dates, JSON.stringify(r)); assert.equal(dates.title, "No publication date found");
  assert.equal(dates.kind, "Attribution");
  await popup.close();
});
