const test = require("node:test");
const assert = require("node:assert/strict");
const lib = require("../extension/lib.js");
const img = require("./fixtures/images");

test("findDisclosure: labelled lines are found, body text is not", () => {
  assert.equal(lib.findDisclosure("Intro\nAI disclosure: Drafted with an assistant.\nMore"), "AI disclosure: Drafted with an assistant.");
  assert.equal(lib.findDisclosure("Generative AI Disclosure — images were produced with Midjourney"), "Generative AI Disclosure — images were produced with Midjourney");
  assert.equal(lib.findDisclosure("Editor's note: this piece was translated with AI."), "Editor's note: this piece was translated with AI.");
  assert.equal(lib.findDisclosure("This article was written with the help of AI and reviewed by an editor."), "This article was written with the help of AI and reviewed by an editor.");
  assert.equal(lib.findDisclosure("Editors' note: An earlier version of this article was assisted by an AI engine. This version has been substantially updated by a staff writer."), "Editors' note: An earlier version of this article was assisted by an AI engine. This version has been substantially updated by a staff writer.", "CNET wording");
  assert.equal(lib.findDisclosure("This article was generated using automation technology and thoroughly edited and fact-checked by an editor on our editorial staff."), "This article was generated using automation technology and thoroughly edited and fact-checked by an editor on our editorial staff.", "Bankrate wording");
  assert.equal(lib.findDisclosure("A generated clip. This video was generated with Sora."), "A generated clip. This video was generated with Sora.", "named generators count");
  assert.equal(lib.findDisclosure("We discuss AI disclosure policies in this essay."), null, "mentions are not disclosures");
  assert.equal(lib.findDisclosure("Disclosure: the author owns shares in Acme."), null, "non-AI disclosures are ignored");
  assert.equal(lib.findDisclosure(""), null);
  assert.equal(lib.findDisclosure("AI disclosure: " + "x".repeat(400)), null, "over-long lines are skipped");
});

test("safeHttpUrl rejects non-http schemes", () => {
  assert.equal(lib.safeHttpUrl("https://example.com/a"), "https://example.com/a");
  assert.equal(lib.safeHttpUrl("javascript:alert(1)"), null);
  assert.equal(lib.safeHttpUrl("data:text/html,hi"), null);
  assert.equal(lib.safeHttpUrl("/relative"), null);
  assert.equal(lib.safeHttpUrl(undefined), null);
});

test("parseYouTubeUrl accepts watch, Shorts, live, embed and youtu.be", () => {
  const id = "dQw4w9WgXcQ";
  assert.deepEqual(lib.parseYouTubeUrl(`https://www.youtube.com/watch?v=${id}&t=10`), { id, kind: "watch", canonicalUrl: `https://www.youtube.com/watch?v=${id}` });
  assert.deepEqual(lib.parseYouTubeUrl(`https://youtube.com/shorts/${id}`), { id, kind: "shorts", canonicalUrl: `https://www.youtube.com/shorts/${id}` });
  assert.equal(lib.parseYouTubeUrl(`https://youtu.be/${id}?si=abc`).id, id);
  assert.equal(lib.parseYouTubeUrl(`https://m.youtube.com/watch?v=${id}`).id, id);
  assert.equal(lib.parseYouTubeUrl(`https://www.youtube.com/live/${id}`).kind, "live");
  assert.equal(lib.parseYouTubeUrl(`https://www.youtube.com/embed/${id}`).id, id);
  assert.equal(lib.parseYouTubeUrl("https://www.youtube.com/"), null);
  assert.equal(lib.parseYouTubeUrl("https://www.youtube.com/watch?v=short"), null);
  assert.equal(lib.parseYouTubeUrl("https://notyoutube.com/watch?v=" + id), null);
  assert.equal(lib.parseYouTubeUrl("https://evil.com/youtube.com/watch?v=" + id), null);
});

test("isRestrictedUrl", () => {
  assert.equal(lib.isRestrictedUrl("chrome://extensions"), true);
  assert.equal(lib.isRestrictedUrl("https://chromewebstore.google.com/detail/x"), true);
  assert.equal(lib.isRestrictedUrl("file:///Users/x/a.html"), true);
  assert.equal(lib.isRestrictedUrl("https://example.com"), false);
  assert.equal(lib.isRestrictedUrl(undefined), true);
});

test("detectC2PA finds manifest stores and distinguishes missing", () => {
  assert.deepEqual(lib.detectC2PA(img.jpeg({ withC2PA: true })), { format: "jpeg", present: true, how: "JPEG APP11 JUMBF segment" });
  assert.deepEqual(lib.detectC2PA(img.jpeg()), { format: "jpeg", present: false, how: null });
  assert.deepEqual(lib.detectC2PA(img.png({ withC2PA: true })), { format: "png", present: true, how: "PNG caBX chunk" });
  assert.deepEqual(lib.detectC2PA(img.png()), { format: "png", present: false, how: null });
  assert.deepEqual(lib.detectC2PA(img.webp({ withC2PA: true })), { format: "webp", present: true, how: "WebP C2PA chunk" });
  assert.deepEqual(lib.detectC2PA(img.webp()), { format: "webp", present: false, how: null });
  assert.equal(lib.detectC2PA(Buffer.from("not an image")).format, "unknown");
  assert.equal(lib.detectC2PA(new Uint8Array(0)).format, "unknown");
});

test("explainPageError maps Chrome errors to guidance", () => {
  assert.match(lib.explainPageError("Cannot access contents of the page", "https://x.com"), /does not let extensions/);
  assert.match(lib.explainPageError("anything", "chrome://extensions"), /does not let extensions/);
  assert.match(lib.explainPageError("No tab with id 5"), /tab closed/);
  assert.match(lib.explainPageError("weird"), /\(weird\)/);
});

test("evidence normalizes and sanitizes", () => {
  const e = lib.evidence({ kind: lib.KIND.PLATFORM, status: lib.STATUS.FOUND, title: "t", sourceUrl: "javascript:x" });
  assert.equal(e.sourceUrl, null);
  assert.equal(lib.evidence({}).kind, lib.KIND.UNKNOWN);
  assert.equal(lib.evidence({ statusText: "Hand-off" }).statusText, "Hand-off");
});

test("describeSourceType maps IPTC digital source types", () => {
  assert.equal(lib.describeSourceType("http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"), "Created by a generative AI model");
  assert.equal(lib.describeSourceType("http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture"), "Captured with a camera or scanner");
  assert.equal(lib.describeSourceType("http://example.com/x/custom"), "Source type: custom");
  assert.equal(lib.describeSourceType(null), null);
});

const fs = require("fs");
const path = require("path");
test("parseYouTubeWatchHtml extracts How-this-was-made entries from fetched HTML", () => {
  const read = n => fs.readFileSync(path.join(__dirname, "fixtures", n), "utf8");
  const ai = lib.parseYouTubeWatchHtml(read("youtube-watch-ai.html"));
  assert.equal(ai.isWatchPage, true); assert.equal(ai.title, "AI fruit videos");
  assert.equal(ai.entries.length, 1, "duplicate sections collapse");
  assert.deepEqual(ai.entries[0], { label: "Made with AI", description: "Sounds or visuals were altered or fully generated.", helpUrl: "https://support.google.com/youtube/answer/15447836?hl=en", type: "ai" });
  const dub = lib.parseYouTubeWatchHtml(read("youtube-watch-dubbed.html"));
  assert.equal(dub.entries[0].type, "dubbed"); assert.equal(dub.entries[0].label, "Auto-dubbed");
  const none = lib.parseYouTubeWatchHtml(read("youtube-watch-none.html"));
  assert.equal(none.isWatchPage, true); assert.equal(none.entries.length, 0);
  const consent = lib.parseYouTubeWatchHtml(read("youtube-consent.html"));
  assert.equal(consent.isWatchPage, false);
  assert.equal(lib.parseYouTubeWatchHtml(null).isWatchPage, false);
});

test("youTubeEntryType prefers the help-link id over wording", () => {
  assert.equal(lib.youTubeEntryType("https://support.google.com/youtube/answer/15447836?hl=es", "Hecho con IA", ""), "ai");
  assert.equal(lib.youTubeEntryType("https://support.google.com/youtube/answer/15569972", "", ""), "dubbed");
  assert.equal(lib.youTubeEntryType(null, "Altered or synthetic content", ""), "ai");
  assert.equal(lib.youTubeEntryType(null, "Something else", ""), "other");
  assert.equal(lib.isSingleUrl("https://youtu.be/dQw4w9WgXcQ"), true);
  assert.equal(lib.isSingleUrl("see https://youtu.be/dQw4w9WgXcQ"), false);
});

test("detectPlatform recognises social and video hosts and extracts handles", () => {
  const ig = lib.detectPlatform("https://www.instagram.com/reel/DgphpGmzQB1/");
  assert.equal(ig.id, "instagram"); assert.equal(ig.isPost, true); assert.equal(ig.noun, "reel"); assert.equal(ig.handle, null); assert.equal(ig.hasLabels, true);
  const tt = lib.detectPlatform("https://www.tiktok.com/@openai/video/7417027468400561450?lang=en");
  assert.equal(tt.id, "tiktok"); assert.equal(tt.handle, "openai"); assert.equal(tt.canonicalUrl, "https://www.tiktok.com/@openai/video/7417027468400561450");
  assert.equal(lib.detectPlatform("https://www.threads.net/@zuck/post/C8xyz").handle, "zuck");
  const x = lib.detectPlatform("https://x.com/someone/status/1234567890");
  assert.equal(x.id, "x"); assert.equal(x.hasLabels, false); assert.match(x.note, /does not label/);
  assert.equal(lib.detectPlatform("https://vimeo.com/123456").id, "vimeo");
  assert.equal(lib.detectPlatform("https://www.pinterest.com/pin/1234/").noun, "Pin");
  assert.equal(lib.detectPlatform("https://www.linkedin.com/posts/someone_activity-1-abc").id, "linkedin");
  assert.equal(lib.detectPlatform("https://www.linkedin.com/pulse/linkedins-new-features-top-voices-collaborative-lysgaard-vind-lrujf"), null, "Pulse articles use the article reader");
  assert.equal(lib.detectPlatform("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), null, "YouTube has its own reader");
  assert.equal(lib.detectPlatform("https://example.com/instagram.com/reel/x"), null);
  assert.equal(lib.detectPlatform("not a url"), null);
});

test("STATUS_LABEL carries the evidence-describing badge texts", () => {
  assert.equal(lib.STATUS_LABEL.CREDENTIALS_PRESENT, "Credentials present, unverified");
  assert.equal(lib.STATUS_LABEL.NOTHING_FOUND, "Nothing found");
  assert.equal(lib.STATUS_LABEL.COULD_NOT_CHECK, "Could not check");
});

test("pendingRequestFromMenuClick maps a selection click to a passage request", () => {
  const r = lib.pendingRequestFromMenuClick({ menuItemId: "isitai-passage", selectionText: "  Hello\n  world ", pageUrl: "https://a.test/post", frameId: 0 }, { id: 7, url: "https://a.test/post" }, 1000);
  assert.deepEqual(r, { kind: "passage", tabId: 7, frameId: 0, pageUrl: "https://a.test/post", selectionText: "Hello world", createdAt: 1000 });
  assert.equal(lib.pendingRequestFromMenuClick({ menuItemId: "isitai-passage", selectionText: "   " }, { id: 7 }, 1000), null, "empty selection is dropped");
  const long = lib.pendingRequestFromMenuClick({ menuItemId: "isitai-passage", selectionText: "x".repeat(5000) }, { id: 7 }, 1000);
  assert.equal(long.selectionText.length, 2000, "selection is clipped");
});

test("pendingRequestFromMenuClick maps an image click and rejects non-http images", () => {
  const ok = lib.pendingRequestFromMenuClick({ menuItemId: "isitai-image", srcUrl: "https://cdn.test/a.jpg", pageUrl: "https://a.test/" }, { id: 3 }, 5);
  assert.deepEqual(ok, { kind: "image", tabId: 3, frameId: 0, pageUrl: "https://a.test/", srcUrl: "https://cdn.test/a.jpg", createdAt: 5 });
  const bad = lib.pendingRequestFromMenuClick({ menuItemId: "isitai-image", srcUrl: "data:image/png;base64,AAAA" }, { id: 3 }, 5);
  assert.equal(bad.kind, "image"); assert.equal(bad.srcUrl, null); assert.equal(bad.error, "not-http");
  assert.equal(lib.pendingRequestFromMenuClick({ menuItemId: "other" }, { id: 3 }, 5), null);
  assert.equal(lib.pendingRequestFromMenuClick({ menuItemId: "isitai-image", srcUrl: "https://x.test/a.jpg" }, null, 5), null, "no tab, no request");
});

test("isPendingActionable requires the same tab and a fresh timestamp", () => {
  const req = { kind: "passage", tabId: 7, createdAt: 10_000 };
  assert.equal(lib.isPendingActionable(req, 7, 20_000), true);
  assert.equal(lib.isPendingActionable(req, 8, 20_000), false, "other tab");
  assert.equal(lib.isPendingActionable(req, 7, 10_000 + 60_000), false, "60 s is too old");
  assert.equal(lib.isPendingActionable(req, 7, 9_000), false, "clock went backwards");
  assert.equal(lib.isPendingActionable(null, 7, 20_000), false);
});

test("summaryText groups findings, gaps and unchecked items with sources and scopes", () => {
  const S = lib.STATUS, L = lib.STATUS_LABEL;
  const text = lib.summaryText([
    { kind: "Attribution", status: S.FOUND, statusText: L.BYLINE_FOUND, title: "Published byline: Jane", sourceUrl: "https://a.test/jane", scope: "This article" },
    { kind: "Platform disclosure", status: S.FOUND, statusText: L.DISCLOSURE_FOUND, title: "Explicit AI-use disclosure in the article text", quote: "This article was drafted with AI.", sourceUrl: "https://a.test/post", scope: "The whole article" },
    { kind: "Unknown", status: S.MISSING, title: "No Content Credentials in 3 images checked", scope: "Images in this article" },
    { kind: "Unknown", status: S.UNAVAILABLE, title: "2 images were unreadable", scope: "Images in this article" },
  ], { title: "A post", url: "https://a.test/post", checkedAt: "2026-12-09T10:00:00.000Z" });
  assert.equal(text, [
    "IsItAI check · A post", "https://a.test/post", "Checked 2026-12-09T10:00:00.000Z", "",
    "Found",
    "- Byline found · Published byline: Jane · Source: https://a.test/jane · Applies to: This article",
    "- Disclosure found · Explicit AI-use disclosure in the article text · “This article was drafted with AI.” · Source: https://a.test/post · Applies to: The whole article",
    "", "Nothing found", "- No Content Credentials in 3 images checked · Applies to: Images in this article",
    "", "Could not check", "- 2 images were unreadable · Applies to: Images in this article",
    "", "Absence of evidence is not evidence of human-only authorship. Generated by IsItAI, a local-first extension.",
  ].join("\n"));
  assert.ok(!lib.summaryText([], { url: "https://a.test" }).includes("Found\n"), "empty sections are omitted");
});

test("disclosureScope classifies what a disclosure covers", () => {
  assert.equal(lib.disclosureScope("Editor's note: Illustrations for this article were generated with Midjourney."), "images");
  assert.equal(lib.disclosureScope("This article was translated with AI."), "translation");
  assert.equal(lib.disclosureScope("The audio version of this story was produced with ElevenLabs."), "audio");
  assert.equal(lib.disclosureScope("AI disclosure: the key takeaways summary was generated with AI."), "summary");
  assert.equal(lib.disclosureScope("This article was drafted with AI and edited by a human."), "text");
  assert.equal(lib.disclosureScope("AI disclosure: ChatGPT was used."), "whole");
  assert.equal(lib.scopeText("images"), "Images in this article only");
  assert.equal(lib.scopeText("text"), "This article's text");
  assert.equal(lib.scopeText("whole"), "This article");
  assert.equal(lib.scopeCoversText("images"), false);
  assert.equal(lib.scopeCoversText("text"), true);
  assert.equal(lib.scopeCoversText("whole"), true);
});

test("normaliseDate and describeDates", () => {
  assert.equal(lib.normaliseDate("2025-03-04T10:20:00Z"), "2025-03-04");
  assert.equal(lib.normaliseDate("March 4, 2025"), "2025-03-04");
  assert.equal(lib.normaliseDate("not a date"), null);
  assert.equal(lib.normaliseDate(""), null);
  assert.equal(lib.describeDates({ published: "2025-03-04", modified: "2025-03-09" }), "Published 2025-03-04, updated 2025-03-09");
  assert.equal(lib.describeDates({ published: "2025-03-04", modified: "2025-03-04" }), "Published 2025-03-04");
  assert.equal(lib.describeDates({ published: "2022-09-13", modified: "2022-09-12" }), "Published 2022-09-13", "a modified date before publication is ignored (seen on dailymaverick.co.za)");
  assert.equal(lib.describeDates({ published: null, modified: "2025-03-09" }), "Updated 2025-03-09");
  assert.equal(lib.describeDates({}), null);
});

test("findDisclosure: wording seen on live pages in December 2026", () => {
  const ap = "This story was generated by Automated Insights (http://automatedinsights.com/ap) using data from Zacks Investment Research. Access a Zacks stock report on OLLI at https://www.zacks.com/ap/OLLI";
  assert.equal(lib.findDisclosure(ap), ap, "AP earnings snapshot on chron.com");
  const benzinga = "This article was generated by Benzinga's automated content engine and reviewed by an editor.";
  assert.equal(lib.findDisclosure(benzinga), benzinga);
  const cnet = "Correction: An earlier version of this article was assisted by an AI engine and it mischaracterized some aspects of CDs, savings accounts and loan payments.";
  assert.equal(lib.findDisclosure(cnet), cnet, "CNET compound-interest correction");
  const maverick = "PS: The two images in the header for this article were created by the author in Midjourney, using the prompt, “Angry artist”.";
  assert.equal(lib.findDisclosure(maverick), maverick, "Daily Maverick postscript");
  assert.equal(lib.disclosureScope(maverick), "images");
  assert.equal(lib.findDisclosure("This blog post was written with AI 🤖"), "This blog post was written with AI 🤖", "next-topic.com heading");
  const bankrate = "Our writers and editors used an in-house natural language generation platform to assist with portions of this article, allowing them to focus on adding information that is uniquely helpful.";
  assert.equal(lib.findDisclosure(bankrate), bankrate, "Bankrate NLG variant");
  const early = "[Editor's note: We attempted to make the artwork for this story on Midjourney, the header image shows a sampling of our hilariously bad results.]";
  assert.equal(lib.findDisclosure(early), early, "bracketed editor's note");
  const buzzfeed = "This article was collaboratively written by Jonah Peretti + Buzzy, our creative AI assistant.";
  assert.equal(lib.findDisclosure(buzzfeed), buzzfeed, "BuzzFeed travel guides, March 2023");
  assert.equal(lib.findDisclosure("This post was co-written with ChatGPT and edited by hand."), "This post was co-written with ChatGPT and edited by hand.");
  assert.equal(lib.findDisclosure("We discuss how Automated Insights writes earnings stories for the AP."), null, "mentions are still not disclosures");
  assert.equal(lib.findDisclosure("Our team used an AI tool to analyse the survey data for this report's charts."), null, "tool use that is not about writing this article");
});

test("describeInvalidCredentials tells an expired certificate apart from tampering", () => {
  const expired = lib.describeInvalidCredentials(["signingCredential.expired"]);
  assert.match(expired.title, /expired/); assert.match(expired.detail, /not by itself a sign of tampering/); assert.match(expired.detail, /signingCredential\.expired/);
  const hash = lib.describeInvalidCredentials(["assertion.dataHash.mismatch"]);
  assert.match(hash.title, /changed after signing/); assert.match(hash.detail, /edited, re-encoded or replaced/);
  const both = lib.describeInvalidCredentials(["signingCredential.expired", "assertion.dataHash.mismatch"]);
  assert.match(both.title, /changed after signing/, "a hash mismatch outranks an expired certificate");
  assert.match(lib.describeInvalidCredentials(["signingCredential.revoked"]).title, /revoked/);
  const other = lib.describeInvalidCredentials(["claimSignature.mismatch"]);
  assert.equal(other.title, "Content Credentials are invalid"); assert.match(other.detail, /claimSignature\.mismatch/);
  assert.match(lib.describeInvalidCredentials([]).detail, /validation failed/);
});
