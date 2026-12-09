# IsItAI - AI Content Detector

Local-first Chrome Manifest V3 extension that shows where evidence of AI use comes from and what it applies to. Plain JavaScript, no build step, minimal permissions (`activeTab`, `scripting`, `contextMenus`, `storage`; optional `youtube.com` host).

## Layout

- `extension/` is the unpacked extension. `lib.js` holds pure logic shared with tests; `inspect.js` is injected after `lib.js` into the active tab and must stay self-contained apart from `self.ContentEvidence`; `popup.js` only wires UI and maps results to evidence cards.
- `background.js` registers the right-click entries (Check this passage, Verify this image) and stores a `pendingRequest` in `chrome.storage.session`; `pending.js` is the handler registry (`self.IsItAI.registerPending(kind, handler)`); handlers receive `(request, tab, ui)` and return cards. `popup.js` consumes the request on open and otherwise auto-runs.
- `tests/unit.test.js` covers `lib.js`. `tests/e2e.test.js` drives the real popup in Chromium through `tests/harness.js`. Fixtures live in `tests/fixtures/`; screenshots are the Chrome test record.
- `tools/make_icons.py` regenerates icons; `tools/record-demo.js` (`npm run demo`) re-records `docs/demo/isitai-demo-v2.webm` through the real popup and should be rerun when the UI changes. `build.py` and `content-evidence/` are the superseded first prototype and can be deleted.

## UX conventions

- The page check auto-runs when the popup opens on a checkable tab (the toolbar click is the `activeTab` gesture); the button then reads “Check again”. Restricted tabs never auto-run.
- Every page check ends with `showSummary` and `setBadge`; `background.js` clears the badge on navigation. Keep toolbar badge text to AI / SIG / ! / · (plus … while a right-click result is waiting).
- Findings with an `anchor` (`{type:"text",text}` or `{type:"image",url}`) get a Show on page action; `highlight.js` draws a temporary overlay and never edits page nodes. Copy summary uses `summaryText` (lib.js): Found / Nothing found / Could not check sections, sources, scopes, disclaimer.
- The in-popup How to use panel (`#howto`) is the single place for label explanations; card actions link to it rather than to external pages.

## Working rules

- Badge texts come from `STATUS_LABEL` in `lib.js` and describe the evidence found, never a verdict. E2e tests seed `pendingRequest` (`seedPending` in `tests/e2e.test.js`) instead of clicking native menus, which Playwright cannot do.
- Run `npm test` before claiming anything works, and `npm run test:live` after touching YouTube or C2PA detection. Add a fixture and an e2e case for every new page type or state.
- Label evidence as **Signed provenance**, **Platform disclosure**, **Detector signal**, or **Unknown**; a byline is an **Attribution**. Every card shows its source and scope.
- Distinguish missing credentials, invalid credentials, and an unavailable check. Never collapse them into one message.
- No AI percentages or sentence-level verdicts. Absence of evidence is never presented as proof of human authorship.
- Render extracted text as text (`textContent`), accept only http(s) links (`safeHttpUrl`), keep page access user-triggered, and never send content or files to a third party without an explicit, labelled user action.
- Keep the popup CSP at `script-src 'self' 'wasm-unsafe-eval'`; no inline scripts, no eval, no sandbox pages (sandboxed origins cannot create workers). Test waits must use locators, not `waitForFunction`.
- Never commit `extension/vendor/`; rebuild it with `npm run build:c2pa` after upgrading `@contentauth/c2pa-web`.

## Scope

| Input | Behaviour |
| --- | --- |
| Blog or article | Article-scoped byline and author link (rel=author, JSON-LD, byline markup, meta); generic bylines marked Weak; AI badge beside the byline; explicit AI-use disclosure with the page URL as source; partial reads under 400 characters reported as Could not check; up to six article images scanned for C2PA. |
| Selected passage (right-click) | `passage.js` + `passage-inspect.js`. Shows the passage beside the byline, publication dates (JSON-LD, article meta, time element) and every disclosure, including footer, aside, footnote and editor's-note ones. `disclosureScope` keeps a narrow scope (images, translation, audio, summary); the passage card stays Nothing found unless a disclosure covers the text. No text classification, ever. |
| YouTube page or pasted link | Watch, Shorts, live, embed and youtu.be. Pasted links (Link tab) fetch the watch page under the optional youtube.com host permission and parse `howThisWasMadeSectionViewModel` from ytInitialData (`parseYouTubeWatchHtml`). On-page checks read the `how-this-was-made-section-view-model` element (present in the DOM while collapsed/hidden); current label text is “Made with AI”, older “Altered or synthetic content” still accepted; “Auto-dubbed” is scoped to audio only. Non-YouTube links open in a tab for user-triggered inspection. Label applies to the whole video unless a segment is stated. |
| Real pages used as references | CNET compound-interest page (rel=author says “See full bio”; correction note), AP earnings snapshots on Yahoo Finance and chron.com (“generated by Automated Insights”), BuzzFeed's 2023 Buzzy travel guides (“collaboratively written by … Buzzy, our creative AI assistant”), LinkedIn Pulse articles (byline from JSON-LD; `/pulse/` is routed to the article reader, not the platform check), Daily Maverick (postscript about Midjourney header images), InfoQ (byline, nothing found), Pixel 10 Pro originals on Wikimedia Commons (Signature valid, signed by Google LLC; an older one fails with `signingCredential.expired`, which `describeInvalidCredentials` explains as an expired certificate rather than tampering). Medium, DZone, apnews.com, Forbes, OpenAI and Benzinga block headless Chromium; LinkedIn collaborative articles need a login; publisher CDNs strip Content Credentials. `npm run demo` writes `docs/demo/isitai-demo-v2.webm` (title, section and summary cards drawn inside the popup page; `DEMO_OUT` overrides the name). |
| Social/video platform page | `detectPlatform` (lib.js) recognises Instagram, Facebook, Threads, TikTok, Pinterest, LinkedIn, X, Vimeo. `inspect.js` reads the platform's label wording (chip + explanation sheet) from visible text and attributes, scoped to the post container, and the account from the URL or header link. Login walls → Could not check. Wording is from public docs; tune with the “Copy page diagnostic” output users send. |
| Image file or right-clicked image | Local C2PA container detection, then local validation via `@contentauth/c2pa-web` bundled into the popup (source in `verifier/`, built into gitignored `vendor/` by `npm run build:c2pa`, which patches the SDK's https-only worker check so the worker loads from `vendor/c2pa_worker.js`; `npm run zip` runs it first and fails if the bundle is missing). `verifyBytes` is shared by the Image tab and `image-page.js`, which fetches a right-clicked image inside the page (cookies, then cookie-less), falling back to a popup-side fetch for sandboxed pages (activeTab covers the tab's own origin). Report Nothing found / Credentials present, unverified / Signature valid / Signer trusted / Invalid / malformed / cross-site distinctly, plus recorded `c2pa.actions`; Invalid cards name the reason via `describeInvalidCredentials` (expired certificate, revoked certificate, data-hash mismatch, other). Reverse image search (Google Lens, TinEye) is offered only for URL images with no credentials and sends only the address, on click. Hand-off to Verify stays as a second opinion. |

Removed on 2026-12-08: pasted-text checking. The Link tab replaced it the same day. Do not reintroduce AI-text detection or verdicts.

Deferred: trust-list configuration (default off), validating article images (presence only today), generic video URLs, transcripts, uploaded clips with timestamped findings.
