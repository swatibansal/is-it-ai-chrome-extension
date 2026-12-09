# IsItAI - AI Content Detector

A local-first Chrome (Manifest V3) extension that shows **where evidence of AI use comes from and what it applies to**. Despite the word “detector” in the name, it never scores content, never guesses percentages, and never sends page text or files anywhere: it reports disclosures, labels, bylines and signed Content Credentials, each with its source.

Every result is a card with:

| Field | Meaning |
| --- | --- |
| Label | **Signed provenance**, **Platform disclosure**, **Detector signal**, **Unknown**, or **Attribution** (a byline is an attribution, not AI-use evidence) |
| Status | Found, Not found, Could not check, or a specific state such as *Present, unverified* |
| Source | Where the evidence was read from, linked when it is an http(s) URL |
| Applies to | The scope the evidence covers: this article, the whole video, this image file |

## Demo video

[`docs/demo/isitai-demo.webm`](docs/demo/isitai-demo.webm) (about 75 seconds, 2.5 MB) walks through every feature with the files the test suite uses: the How to use panel, a blog check with Copy summary and Show on page, article images, the live "Made with AI" Short, an Instagram reel fixture, a right-click passage check whose editor's note covers only the illustrations, right-click image checks (nothing embedded, then a broken container), the Link tab, and the c2pa-rs files `C.jpg`, `E-sig-CA.jpg` and `no_manifest.jpg` on the Image tab. Regenerate it with `npm run demo` (drives the real popup in Chromium; needs network for the Short).

## Install (unpacked)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension/` folder.
3. Pin **IsItAI** from the puzzle-piece menu.

Permissions: `activeTab`, `scripting`, `contextMenus` (the two right-click entries) and `storage` (a right-click request is kept in session storage for up to a minute), plus an optional `youtube.com` host permission for the Link tab. The page is read only after you click the toolbar icon or one of the right-click entries, and only in the tab you clicked from. A tiny background worker registers the right-click entries and clears the toolbar badge when a tab navigates.

## How to use

The popup opens with a short **How to use** panel on first run (reopen it any time from the **?** button or the footer link). It also runs the page check by itself as soon as you click the toolbar icon on a checkable page, shows a one-line summary with a **Copy summary** button, and leaves a badge on the toolbar icon: **AI** when a disclosure or AI label was found, **SIG** when a signed image was found, **!** when credentials are invalid, and a dot when nothing was found. The badge clears when the tab navigates.

Each card carries a small badge that names the evidence found (**Byline found**, **Disclosure found**, **Label found**, **Credentials present, unverified**, **Signature valid**, **Signer trusted**, **Invalid**, **Nothing found**, **Could not check**), never a judgement about the content. Findings that exist on the page get a **Show on page** button, which scrolls to the byline, disclosure line or image and outlines it for a few seconds without changing the page. **Copy summary** produces a plain-text report: page title and URL, time checked, then *Found*, *Nothing found* and *Could not check* sections with each finding's source link and scope, ending with the reminder that absence is not proof.

Two right-click entries extend the page check:

- **Check this passage with IsItAI** on selected text shows the passage beside the article's byline, publication and update dates, and every disclosure on the page, including editor's notes and footnotes, each with its stated scope. The passage itself stays **Nothing found** unless a disclosure covers the article's text; a note that says only the illustrations were AI-generated is reported as exactly that.
- **Verify this image with IsItAI** on any image fetches the file inside the page (same cookies and cache the page used) and verifies it locally, with the same distinct states as the Image tab. When nothing is embedded and the image has a web address, two opt-in buttons open Google Lens or TinEye with that address; files from your device never get that offer.

On Chrome 127 and later the popup opens by itself after a right-click; on older versions the toolbar icon shows **…** until you click it.

Three tabs, one question each. Try these real examples; they are the same ones `npm run test:live` checks every run.

**This page.** Open a video or article and click the toolbar icon. The check runs on its own; **Check again** re-runs it.

- `https://www.youtube.com/shorts/KoOY36Glshc` shows a *Platform disclosure* card: **YouTube label: Made with AI**, quoting YouTube's "Sounds or visuals were altered or fully generated", scoped to the whole Short, with a button to YouTube's explanation. The label is hidden inside the Short's description sheet, so the extension finds what the page itself does not show.
- `https://www.youtube.com/watch?v=ODyROOW1dCo` (Google's Veo 3 launch video) shows **YouTube label: Auto-dubbed**, scoped to dubbed audio tracks only. Despite being Veo output it carries no "Made with AI" label, and the card says exactly that and nothing more.
- `https://blog.mozilla.org/en/mozilla/ai/ai-2023s-most-celebrated-influencer/` shows an *Attribution* card with the author's linked profile and an *Unknown* card: no explicit AI-use disclosure in the article text, with the reminder that absence is not proof.

![Short with a Made with AI label](docs/screenshots/page-youtube-short.png)

**Link.** Paste a YouTube link and press Enter. Chrome asks once for permission to contact youtube.com; the extension then reads the video's public page and shows the same label cards without opening a tab. Paste the Short above to see "Made with AI" appear in about a second. Non-YouTube links get an "Open in a new tab" button, because articles have to be read in a tab you are looking at.

![Link check of a Short](docs/screenshots/link-youtube-short.png)

**Image.** Drop an image file. Download `C.jpg` and `E-sig-CA.jpg` from the c2pa-rs test suite (`https://github.com/contentauth/c2pa-rs/tree/main/sdk/tests/fixtures`) or use the copies in `tests/fixtures/c2pa/`:

- `C.jpg`: **Valid signature**, signed by "C2PA Test Signing Cert", with the recorded step "Created, created by an algorithm, with Make Test Images". 
- `E-sig-CA.jpg`: **Invalid**, with the failure code `claimSignature.mismatch`. The recorded steps are shown but marked as unverified claims.
- `no_manifest.jpg`: **No Content Credentials embedded**.

![Valid Content Credentials](docs/screenshots/image-valid-credentials.png)

Everything above runs on your device. The only network request the extension itself makes is the Link tab's fetch of the YouTube page you pasted.

## What it checks

**This page**
- Articles and blogs: the article-scoped byline (`rel=author` link, then JSON-LD `Article`/`NewsArticle`/`BlogPosting` author, then byline markup, then `<meta name="author">`), the linked author profile, and the first explicit AI-use disclosure line in the article text, with the page URL as the source. Generic bylines such as "Money Staff" are shown as **Weak** attributions. An "AI" badge or tooltip beside the byline is reported as a publisher disclosure.
- Article images: up to six images in the article are fetched by the page (same request the page already made) and scanned for an embedded Content Credentials manifest. Images whose host blocks cross-site reads are counted as unreadable, not as missing.
- Partial reads: when fewer than 400 characters of the article are readable (paywall, consent screen, app shell), the card says so instead of claiming nothing was found.
- YouTube watch, Shorts and live pages: the uploader disclosure YouTube shows under **“How this was made”** in the description. Entries are identified by YouTube's help-link URL, so they are recognised in every language (“Made with AI”, “Hecho con IA”, …); the older visible “Altered or synthetic content” wording is still accepted. The section is read from the DOM even while the description is collapsed or, on Shorts, while the description panel is closed. Scope is the whole video. “Auto-dubbed” entries are reported separately and scoped to dubbed audio tracks only.
- Browser, Web Store and local-file pages are reported as not checkable instead of failing silently.
- Every finding that exists on the page carries a **Show on page** action (temporary outline, no page changes), and **Copy summary** writes a sectioned plain-text report with sources and scopes.

**Selected passage (right-click)**
- Select text in an article and choose **Check this passage with IsItAI**. The result shows the passage, the byline, publication and update dates (JSON-LD `datePublished`/`dateModified`, then `article:published_time` meta, then the first `<time datetime>`), the body disclosure, and disclosures found in footers, asides, footnotes and editor's notes.
- Each disclosure keeps its stated scope: images only, translation only, audio only, summary only, the article's text, or the whole article. The passage card stays **Nothing found** unless a disclosure covers the text; it never guesses from the text itself.

**Image**
- Reads the file on your device and detects whether a C2PA manifest store (Content Credentials) is embedded in JPEG (APP11 JUMBF), PNG (`caBX`), WebP (`C2PA`) or HEIC/AVIF (`uuid` box).
- When credentials are present, validates them locally with the official `@contentauth/c2pa-web` SDK (bundled into the popup): **Signature valid** (claims unaltered since signing), **Signer trusted** (when a trust list is configured), or **Invalid** (tampered or broken), with the signer, signing time, claim generator, and the recorded `c2pa.actions` such as "Created, created by a generative AI model, with Adobe Firefly".
- Distinguishes **Nothing found** (no credentials embedded), **Credentials present, unverified** (the local verifier is not built), **malformed**, and **Invalid**. A labelled hand-off to Content Credentials Verify remains as a second opinion. The extension never uploads the file.
- Right-click any image on a page and choose **Verify this image with IsItAI**: the page fetches the file with its own cookies and cache, and the same verification runs on it. Hosts that block the read give **Could not check** with a pointer to the Image tab. When nothing is embedded and the image has a web address, **Search with Google Lens** and **Search with TinEye** open those sites with the address, only on click.

**Social and video platforms (beta)**
- Instagram, Facebook, Threads, TikTok, Pinterest and LinkedIn pages are recognised and read for the platform's own AI label: Meta's **“AI info”** (and its explanation sheet when open), TikTok's **“AI-generated” / “Creator labeled as AI-generated”**, Pinterest's **“AI modified”**, LinkedIn's **“Cr”** Content Credentials icon. The posting account is reported as the attribution, with a profile link, and an explicit disclosure in the caption is quoted. X and Vimeo are recognised too, with a card saying they have no label system.
- These labels only exist for signed-in users, so a login wall is reported as “Could not check”, not as “nothing found”.
- The label wording comes from public documentation rather than from verified live markup. When a label is visible but the card says “Nothing found”, click **Copy page diagnostic** and share the clipboard text; it lists the matching text nodes and their DOM paths so the reader can be tuned.

**Link**
- Accepts YouTube watch, Shorts, live, embed and youtu.be links. With the optional `https://www.youtube.com/*` permission (requested on first use) it fetches the video's public watch page and parses the "How this was made" section out of YouTube's embedded page data, keyed by help-link id so it works in any language. Consent walls and unavailable videos are reported as "Could not check" with an open-in-tab button.
- Other http(s) links get an "Open in a new tab" button; articles are read in a visible tab with **This page**.
- Pasted prose is refused on purpose. Text carries no source, so nothing about it can be verified, and the earlier text tab was removed because "no disclosure found" read as a verdict.

## Current limitations

- Local C2PA validation needs the vendor bundle (`npm run build:c2pa`, see below). Without it the Image tab falls back to presence detection and the Verify hand-off. No trust list is loaded by default, so a valid signature is reported as "Valid signature" rather than "trusted"; pass `trust: { trustAnchors }` to the `Context` in `extension/verifier/c2pa-verifier.src.js` to enable trust-list checks.
- Article images found by the page check are checked for the presence of credentials only, not validated (their badge says **Credentials present, unverified**). Right-click an image to verify the actual file.
- No AI-generated-text detection, by design. Detectors and LLM judges are unreliable on edited text and penalise non-native writers; the extension only reports evidence with a source.
- YouTube markup can change. Detection keys off the help-link URL rather than the wording, and `npm run test:live` checks a known labelled Short so drift is caught early.
- Disclosure matching is deliberately narrow: labelled lines and short self-describing sentences only. It does not detect paraphrased or footnoted disclosures.
- Cross-site article images cannot be read without CORS headers. They are reported as unreadable.
- Platform label readers (Instagram, TikTok, …) match documented wording; they are unverified against live logged-in markup until diagnostics come back, and they cannot work on login walls.
- The Verify hand-off points at `verify.contentauthenticity.org`; the older `contentcredentials.org/verify` address now 404s via `c2pa.org/verify`.

## Development

```sh
npm install            # Playwright 1.49.1 (uses the Chromium build already in ~/Library/Caches/ms-playwright)
npm install --save-dev @contentauth/c2pa-web@0.17.3 esbuild@0.24.2   # once, for the local verifier
npm run build:c2pa     # bundles the SDK into extension/vendor/ (gitignored; rebuild after upgrades)
npm test               # unit tests, then end-to-end tests in Chromium
npm run test:e2e:headed  # watch the popup being driven
npm run test:live      # opt-in canary against the live Short, the Link tab and c2pa-rs fixtures; refreshes docs/screenshots/
npm run icons          # regenerate extension/icons/*.png
npm run demo           # re-record docs/demo/isitai-demo.webm through the real popup
npm run zip            # builds the verifier first (fails if the bundle is missing), then packages extension/
```

Layout:

```
extension/        the unpacked extension (manifest, background.js, popup.html/css/js, lib.js, inspect.js, pending.js, highlight.js, passage*.js, image-page.js, verifier/ source, vendor/ build output, icons/)
tests/            node:test unit tests, Playwright e2e tests, live canary, HTML and binary fixtures, screenshots
docs/             Web Store listing draft; PRIVACY.md at the root
tools/            make_icons.py (dependency-free PNG generator), build-c2pa.mjs (verifier bundle), record-demo.js (demo video)
```

`lib.js` holds the pure logic (disclosure matching, YouTube URL parsing, C2PA container detection, URL sanitising) and is shared by the popup, the injected `inspect.js`, and the unit tests.

### How the local verifier works

The c2pa-web SDK normally creates its Web Worker from a `blob:` URL, which Manifest V3 pages forbid, and its `workerSrc` override only accepts `https:` URLs. `tools/build-c2pa.mjs` bundles `extension/verifier/c2pa-verifier.src.js` with esbuild, relaxing that one check so the worker can load from `vendor/c2pa_worker.js` inside the extension, and copies the worker and the wasm binary alongside. The popup compiles the wasm itself (hence `'wasm-unsafe-eval'` in the CSP) and passes the module to the SDK. No trust list is loaded, so results read "Valid signature" rather than "trusted"; nothing is fetched from the network. If the vendor bundle is missing the Image tab falls back to presence detection.

### How the e2e tests work

The harness copies `extension/` to a temp folder and adds `<all_urls>` host permissions plus the `tabs` permission **for the test copy only**, because automation cannot produce the user gesture that `activeTab` requires. The popup is opened as a tab, the fixture tab is made active, and the real `popup.js` runs against real `chrome.scripting.executeScript`. YouTube pages are served from fixtures via request routing; the Verify hand-off opens the real site. The verified-image test uses real c2pa-rs fixtures in `tests/fixtures/c2pa/` and is skipped until the vendor bundle exists.

## Smoke-test record

Run on 2026-12-08 in Playwright Chromium 131.0.6778.33 with `npm test` (7 unit, 14 e2e):

| Case | Result |
| --- | --- |
| Blog with `rel=author` byline and labelled disclosure | Attribution: Found (linked profile). Platform disclosure: Found, scope “whole article” |
| Blog with JSON-LD author only and self-describing disclosure | Attribution: Found via JSON-LD NewsArticle. Disclosure: Found |
| Blog with no author or disclosure | Attribution: Not found (“Authorship unknown”). Disclosure: Not found, with the not-proof note |
| YouTube watch page, “Made with AI” inside the collapsed description | Platform disclosure: Found, source = canonical video URL, scope whole video |
| YouTube Shorts page, label inside the hidden description panel | Platform disclosure: Found, scope whole Short |
| YouTube “Auto-dubbed” entry (rendered twice by YouTube) | One card, scoped to dubbed audio tracks only |
| YouTube older visible “Altered or synthetic content” marker | Found |
| YouTube page with an empty structured description | Not found (“No ‘How this was made’ label”) |
| Instagram reel with “AI info” (fixture) | Attribution from the post header; label and explanation sheet quoted |
| Instagram reel without a label / login wall (fixtures) | Not found with location hint and diagnostic action / Could not check |
| TikTok video with “Creator labeled as AI-generated” (fixture) | Handle from URL, label found |
| X post (fixture) | Account from URL, “No label system”, caption disclosure quoted |
| `chrome://version` as the active tab | Could not check, explains Chrome's restriction |
| Blog with article images, AI badge beside byline | Signed provenance card for the one image with a C2PA store; badge reported as publisher disclosure; 16px icon skipped |
| Blog with “Money Staff” byline and 7 readable characters | Attribution: Weak; “Only 7 characters of this page were readable” instead of Not found |
| YouTube label in Spanish (“Hecho con IA”) | Found through the help-link URL |
| Synthetic JPEG with a stub APP11 segment | Verifier parses it and reports the container as unreadable (Invalid) |
| c2pa-rs `C.jpg` / `E-sig-CA.jpg` / `no_manifest.jpg` | Valid signature with recorded actions / Invalid / No Content Credentials |
| PNG without credentials | Unknown: Not found (“No Content Credentials embedded”) |
| Text file as image | Could not check (“Unrecognised image format”) |
| First-run How to use, dismissal remembered, reopen from header and footer | Pass |
| Auto-run on popup open, summary line, Copy summary, toolbar badge “AI” | Pass; restricted tabs leave the manual button |
| Keyboard tab navigation, remembered tab, dark mode | Pass; screenshots in `tests/screenshots/` |

Added on 2026-12-09 with `npm test` (18 unit, 32 e2e, c2pa bundle built):

| Case | Result |
| --- | --- |
| Right-click request for a kind with no handler, or older than a minute | Ignored and cleared; the normal page check runs |
| Show on page from the byline card | Overlay appears over the byline and removes itself; an anchor that is not on the page reads “Not visible on page” |
| Copy summary on the auto-run blog | Clipboard holds the sectioned report with “Byline found · Published byline: Jane Writer”, the page URL and the absence reminder |
| Blog with article images | Summary line reads “Credentials present, unverified”, never “Signed image” |
| Passage check, editor's note in the footer covers illustrations only | Passage: Nothing found with “covers images in this article only, not the text”; dates from JSON-LD; note card scoped to “Images in this article only”; body text: no disclosure |
| Passage check, whole-text disclosure, dates from article meta | Passage: Disclosure found, “The article's disclosure covers this passage”; dates from article meta tags |
| Passage check on a page without dates | “Dates not found” card |
| Right-click image without credentials | Nothing found, summary “No Content Credentials in this image”, Google Lens and TinEye buttons with the third-party note |
| Right-click image with a stub C2PA segment | Invalid (container unreadable) with the bundle built; no reverse-search buttons |
| Right-click image on a host that blocks reads | Could not check, “image host did not allow the page to read the file”, points at the Image tab |

### Real-world checks (2026-12-08, live sites in Chromium)

| Input | Result |
| --- | --- |
| `https://www.youtube.com/shorts/KoOY36Glshc` (“AI fruit videos”) | Platform disclosure: **YouTube label: Made with AI**, “Sounds or visuals were altered or fully generated.” Scope: whole Short. An earlier build reported Not found because it only knew the old wording. |
| `https://www.youtube.com/watch?v=ODyROOW1dCo` (Google, “Meet Veo 3”) | Platform disclosure: **YouTube label: Auto-dubbed**, scoped to dubbed audio tracks. No “Made with AI” label is attached, even though the video is Veo output. |
| `https://www.youtube.com/watch?v=9kt9-L1ymFA` (Creator Insider explainer) | Not found: the video talks about the label but does not carry one. |
| `https://www.youtube.com/watch?v=GVOUh3tz9NI` (“Why Some Videos Say 'Altered or Synthetic'”) | Platform disclosure: **YouTube label: Made with AI**, scope whole video. |
| `https://blog.mozilla.org/en/mozilla/ai/ai-2023s-most-celebrated-influencer/` | Attribution: byline “Damiano” from the `rel=author` link, profile linked. No disclosure. |
| `https://en.wikipedia.org/wiki/Content_Authenticity_Initiative` | Attribution: “Contributors to Wikimedia projects” from JSON-LD Article. No disclosure in 17k characters. |
| `https://hoodline.com/2024/06/san-francisco-sees-surge-in-ai-startups/` | Attribution: byline from page markup with author link. Hoodline's AI badge is an icon, not text, so no disclosure is detected. |
| `medium.com` stories opening with “This story was written with the assistance of an AI writing program.” | Medium blocks headless browsers, so this is unverified by automation. In a normal Chrome window the line matches the self-describing disclosure pattern. |
| c2pa-rs fixtures `C.jpg`, `CA.jpg`, `E-sig-CA.jpg`, `XCA.jpg` (signed, including deliberately invalid signatures) | Content Credentials: Present, unverified. The extension cannot tell `E-sig-CA.jpg`'s bad signature from a good one; Verify can. |
| c2pa-rs fixtures `no_manifest.jpg`, `earth_apollo17.jpg`, `sample1.heic`, `sample1.avif` | No Content Credentials embedded. |

Manual check still worth doing in a normal Chrome profile: click the toolbar icon on a live YouTube watch page and a real blog post to confirm the `activeTab` gesture flow, which automation cannot exercise.
