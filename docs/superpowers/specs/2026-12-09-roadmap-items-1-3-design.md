# Design: verifiable findings, blog passage workflow, image workflow

Date: 2026-12-09. Status: approved for planning.

This spec covers the three recommendations from the market analysis ("What I'd build next, in order"),
built in parallel on top of one shared foundation. Everything stays inside the existing product rules in
CLAUDE.md: no scores, no verdicts, every card shows its source and scope, absence is never proof of human
authorship, page access stays user-triggered, nothing is sent to a third party without a labelled click.

## 1. Shared foundation (built first, single commit)

### 1.1 Permissions

`manifest.json` adds `contextMenus` and `storage`. Neither produces an install-time warning. `activeTab`
and `scripting` stay. A context-menu click on a page grants `activeTab` for that tab, so page access remains
user-triggered.

### 1.2 Right-click dispatcher (`background.js`)

On `chrome.runtime.onInstalled`, register two menu items:

| id | title | contexts |
| --- | --- | --- |
| `isitai-passage` | Check this passage with IsItAI | `selection` |
| `isitai-image` | Verify this image with IsItAI | `image` |

On `chrome.contextMenus.onClicked`:

1. Build a pending request with the pure function `pendingRequestFromMenuClick(info, tab, now)` from
   `lib.js` (loaded with `importScripts("lib.js")`). Shape:
   `{ kind: "passage"|"image", tabId, frameId, pageUrl, selectionText?, srcUrl?, createdAt }`.
   `selectionText` is clipped to 2000 characters; `srcUrl` must pass `safeHttpUrl`, otherwise the
   request is dropped and the badge shows `!` with a title explaining that only http(s) images can be read.
2. Write it to `chrome.storage.session` under the key `pendingRequest` (one slot; a newer click replaces an
   older one).
3. Set the badge for that tab to `…` with title "IsItAI: click to see the result".
4. Call `chrome.action.openPopup()` and ignore any rejection. This opens the popup directly on Chrome 127
   and later. On older Chrome the badge prompts the user to click the toolbar icon.

The existing `tabs.onUpdated` badge clearing stays.

### 1.3 Popup hand-off (`popup.js`, `pending.js`)

`extension/pending.js` is loaded before the workstream files and exposes
`self.IsItAI = { handlers: {}, registerPending(kind, handler) }`. Workstream files call `registerPending`
at load time.

On popup open, before auto-run:

1. Read `pendingRequest` from `chrome.storage.session`.
2. It is **actionable** when `tabId` equals the active tab, `createdAt` is under 60 seconds old, and a
   handler is registered for `kind`.
3. If actionable: clear the key, select the This page tab, run `handlers[kind](request, tab)`. The handler
   returns the cards it rendered; the popup calls `showSummary` and `setBadge` as for any page check.
4. If not actionable: clear the key and fall through to the existing auto-run behaviour.

### 1.4 Shared badge vocabulary (`lib.js`)

`STATUS_LABEL` constants replace ad-hoc `statusText` strings on every card:

| constant | text | used for |
| --- | --- | --- |
| `BYLINE_FOUND` | Byline found | attribution cards |
| `DISCLOSURE_FOUND` | Disclosure found | publisher disclosure lines, AI badges |
| `LABEL_FOUND` | Label found | YouTube and platform labels |
| `CREDENTIALS_PRESENT` | Credentials present, unverified | C2PA container found, not validated |
| `SIGNATURE_VALID` | Signature valid | valid signature, no trust list |
| `SIGNER_TRUSTED` | Signer trusted | valid signature and signer on trust list |
| `INVALID` | Invalid | signature or data mismatch |
| `NOTHING_FOUND` | Nothing found | checked, found nothing |
| `COULD_NOT_CHECK` | Could not check | login wall, partial read, unreadable file |

`STATUS` (found / missing / invalid / unavailable) stays as the machine state; `STATUS_LABEL` is the human
text. `summarise()` uses these labels, so the one-line summary can no longer say "Signed image" for a
presence-only hit.

### 1.5 Test seam

Playwright cannot click native context menus. E2e tests seed `pendingRequest` into `chrome.storage.session`
from the popup page before reload, then assert on cards. `pendingRequestFromMenuClick` has unit tests in
`tests/unit.test.js` (selection clipped, non-http image dropped, kinds mapped).

## 2. Workstream 1: verifiable, shareable findings

Owner files: `popup.js` (render, summary, copy, badge regions), `popup.css`, `inspect.js` (anchors only),
new `extension/highlight.js`, `tests/e2e.test.js` cases for show-on-page and copy.

### 2.1 Anchors

`inspect.js` adds an `anchor` to each finding it already produces:

- byline: `{ type: "text", text: <first line of the byline> }`
- disclosure line: `{ type: "text", text: <the line> }`
- AI badge: `{ type: "text", text: <badge text> }`
- YouTube and platform labels: `{ type: "text", text: <label text> }`
- article image: `{ type: "image", url }`

Anchors are plain data; no element references cross the executeScript boundary.

### 2.2 Show on page

Cards with an anchor get a "Show on page" action. `extension/highlight.js` is loaded by `popup.html` and
defines a self-contained function `self.IsItAI.highlightOnPage(anchor)` that uses only DOM APIs. The
action injects it with `chrome.scripting.executeScript({ target, func: highlightOnPage, args: [anchor] })`,
the same pattern `scanImagesInPage` already uses. The highlight:

- finds the first visible element whose trimmed text equals or contains the anchor text (text anchors),
  or the `img` whose `currentSrc`/`src` equals the URL (image anchors);
- scrolls it into view, draws an outline via an injected `<div>` overlay positioned over the element (no
  changes to the page's own DOM nodes or styles), and removes the overlay after 4 seconds or on scroll;
- returns `{ found: true|false }`. When not found the card action text becomes "Not visible on page" for
  3 seconds.

### 2.3 Copy summary

`summaryText(cards, meta)` produces:

```
IsItAI check · <page title>
<page URL>
Checked <ISO date-time>

Found
- Byline found · Jane Doe · Source: <url> · Applies to: this article
- Disclosure found · "This article was drafted with AI…" · Source: <url> · Applies to: this article

Nothing found
- No Content Credentials in 3 images checked · Applies to: images in this article

Could not check
- 2 images unreadable (cross-site) · Applies to: images in this article

Absence of evidence is not evidence of human-only authorship. Generated by IsItAI, a local-first extension.
```

Sections are omitted when empty. Quotes are clipped to 240 characters. All text comes from `textContent`
values already on the cards; nothing is fetched to build the summary.

### 2.4 Badges

`renderCards` shows `card.statusText || STATUS_LABEL for the state`. All existing cards in `popup.js`
switch to the vocabulary in 1.4. The How to use panel's label list gains one line explaining that the
badge describes the evidence found, not a judgement about the content.

## 3. Workstream 2: blog passage workflow

Owner files: new `extension/passage.js` (popup side), new `extension/passage-inspect.js` (page side),
`lib.js` additions (`disclosureScope`, `parseArticleDates`), fixtures `blog-footnote-disclosure.html` and
`blog-passage-dates.html`, e2e cases.

### 3.1 Flow

1. User selects text in an article, right-clicks, chooses "Check this passage with IsItAI".
2. Popup handler for `kind: "passage"` runs `lib.js`, `inspect.js` (existing article result) and
   `passage-inspect.js` in the tab. The passage inspector receives the selection text as an argument
   and returns:
   - `passage`: the selection clipped to 600 characters, plus `containerTag` (p, li, blockquote, figcaption,
     h1-h6) of the block containing the selection start when the selection is still live, else null;
   - `dates`: `{ published, modified, via }` from JSON-LD `datePublished`/`dateModified`, then
     `<meta property="article:published_time|article:modified_time">`, then the first `<time datetime>`
     inside the article scope;
   - `notes`: up to 4 disclosure lines found by `findDisclosure` in footers, asides, footnotes and
     editor's-note containers within the article scope (`footer`, `aside`, `.footnotes`, `[role=doc-endnotes]`,
     `[class*="editor" i][class*="note" i]`, `[class*="disclosure" i]`, `[class*="disclaimer" i]`), each with
     `{ line, where }`.
3. `passage.js` renders, in this order, under a heading "Selected passage":
   - **Passage card.** Kind Unknown, label Nothing found (or Disclosure found when a disclosure's scope
     covers text, see 3.2). Quotes the passage. Detail: "No evidence specific to this passage. A page-level
     byline or disclosure applies to the article, not to any one sentence." Scope: the selected passage.
   - **Attribution card** from the existing article result (unchanged logic).
   - **Publication card.** Kind Attribution with `statusText` "Dates found" or "Dates not found". Title
     "Published <date>, updated <date>" (updated part omitted when absent). Source: the metadata channel
     used (JSON-LD, article meta, or time element). Scope: this article.
   - **Disclosure cards** for the body disclosure and each note, scope from 3.2, source the page URL plus
     where it was found ("editor's note at the end of the article").
   - **AI badge card** when present (existing).
   Each card gets anchors as in 2.1 so Show on page works for notes and the passage.

### 3.2 Disclosure scope (`lib.js`)

`disclosureScope(line)` returns one of `"images"`, `"translation"`, `"audio"`, `"summary"`, `"text"`,
`"whole"`:

- images: illustration, image, photo, artwork, graphic, cover, header image
- translation: translat
- audio: audio, narration, voice, podcast
- summary: summary, key takeaways, TL;DR
- text: article, post, story, text, piece, written, drafted
- whole: none of the above matched

Scope text on the card: "Images in this article only", "The translation only", "The audio version only",
"The summary only", "This article's text", "This article". When the scope is images, translation, audio or
summary, the passage card stays Nothing found with the detail "The disclosure on this page covers
<scope>, not the text."

### 3.3 Limits

No text classification of the passage. No author-page fetching (the author link is shown, not followed).
Login walls and reads under 400 characters report Could not check exactly as the article path does.

## 4. Workstream 3: image workflow

Owner files: new `extension/image-page.js` (popup side), `popup.js` region `checkImage` /
`cardsForVerifiedImage` (refactored into `verifyBytes(bytes, source)` shared by file drop and right-click),
`package.json` scripts, `tools/build-c2pa.mjs` if needed, fixtures, e2e cases.

### 4.1 Flow

1. User right-clicks an image, chooses "Verify this image with IsItAI".
2. Handler for `kind: "image"` runs `func: fetchImageInPage` in the tab with `[srcUrl]`. The page fetches
   the URL with `credentials: "include"`, `cache: "force-cache"`, reads up to 64 MB, and returns
   `{ ok, bytes: <base64 in 1 MB chunks joined>, contentType, size }` or `{ ok: false, error }` with error
   one of `cross-site` (opaque or failed fetch), `too-large`, `not-image`.
3. Popup decodes to a `Uint8Array` and calls `verifyBytes(bytes, { label: <filename from URL>, url: srcUrl })`.
4. `verifyBytes`:
   - `detectC2PA` finds no container → card Unknown, Nothing found, "No Content Credentials embedded",
     plus the reverse-search offer (4.2) when a URL is known.
   - container found and verifier bundle missing → card Signed provenance, Credentials present, unverified,
     detail says the local verifier is not built and offers Content Credentials Verify.
   - verifier runs: Signature valid, Signer trusted, Invalid, or malformed (verifier threw on parse) each as
     a distinct card with the recorded actions card as today.
   - `cross-site` → Could not check, "The image host did not allow the page to read the file. Save it and
     use the Image tab."

### 4.2 Reverse image search (opt-in hand-off)

Only when no credentials were found **and** the image has an http(s) URL. Two ghost buttons in the card
actions: "Search with Google Lens" (`https://lens.google.com/uploadbyurl?url=<encoded>`) and "Search with
TinEye" (`https://tineye.com/search?url=<encoded>`). The card detail states: "Opens a third-party site with
this image's address. Nothing else is sent." Local files dropped on the Image tab never show these buttons.

### 4.3 Build

`package.json`: `"prezip": "npm run build:c2pa"` so the zip always contains a fresh verifier. The build
script already fails loudly if the SDK shape changes; add an explicit check that
`extension/vendor/c2pa_worker.js` and the wasm file exist after the build. The e2e test that skips when the
bundle is absent keeps its skip, and `npm run zip` becomes the documented release command.

### 4.4 Limits

Article images in the page check stay presence-only (CLAUDE.md defers validation). Trust lists stay
off by default; "Signer trusted" appears only when the verifier reports it.

## 5. Integration

- Foundation lands on `main` first.
- Each workstream runs in its own git worktree and branch (`ws1-share`, `ws2-passage`, `ws3-image`), adds
  fixtures and e2e cases, runs `npm test`, and commits.
- Merge order: ws1, ws3, ws2 (ws1 changes the most popup.js lines; ws2 adds mostly new files).
- After merging: `npm test`, `npm run test:live`, update CLAUDE.md (scope table, permissions, badge vocabulary),
  README (right-click entries, release command), PRIVACY.md (reverse-search hand-off, session storage).

## 6. Out of scope

Side panel, in-page chips beyond the temporary highlight, author-page fetching, text classification,
trust-list configuration UI, validating article images in bulk, non-YouTube video URLs.
