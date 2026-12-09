# Workstream 1: verifiable, shareable findings — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every finding can be shown on the page, the badge on each card describes the evidence (not a verdict), and Copy summary produces a structured, source-linked text that also lists what could not be checked.

**Architecture:** `inspect.js` attaches a plain-data `anchor` to each finding. `highlight.js` defines a self-contained `highlightOnPage(anchor)` injected with `executeScript({ func })`. `popup.js` switches every card to the `STATUS_LABEL` vocabulary from lib.js and rewrites `summarise`/`summaryText`.

**Tech Stack:** Chrome MV3, plain JS, Playwright e2e.

Spec: `docs/superpowers/specs/2026-12-09-roadmap-items-1-3-design.md` section 2 and 1.4. Branch from `main` after the foundation commit ("popup: consume right-click pending requests…").

**Ownership (to avoid merge conflicts with the other two workstreams running in parallel):**
- You own: `inspect.js`, `highlight.js`, `popup.css`, the How to use panel in `popup.html`, and in `popup.js` the regions `renderCards`, `cardsForArticle`, `cardsForImages`, `cardsForYouTube`, `cardsForPlatform`, `disclosureCard`, `summarise`, `showSummary`, `summaryText`, `copySummary`, `setBadge`, `checkPage`.
- Do NOT edit `checkImage`, `cardsForVerifiedImage`, the Image tab tests ("image: …" tests), `package.json`, `tools/`, `background.js`, `pending.js`. Workstream 3 owns those; workstream 2 owns `passage*.js`.
- Do not edit `CLAUDE.md`, `README.md`, `PRIVACY.md`; integration does.

---

### Task 1: Badge vocabulary on every page-check card

**Files:**
- Modify: `extension/popup.js` (`STATUS_TEXT`, `renderCards`, card builders listed above)
- Test: `tests/e2e.test.js` (existing assertions)

- [ ] **Step 1: Update existing e2e assertions to the new texts.** Grep: `grep -n '"Found"\|"Not found"\|"Present, unverified"\|"Weak"' tests/e2e.test.js tests/live.test.js`. Apply this table, but leave assertions inside the `image: …` tests untouched (workstream 3 owns them):

| old status text | new text |
| --- | --- |
| `Found` on an Attribution card | `Byline found` (platform account cards too) |
| `Found` on a YouTube or platform label card | `Label found` |
| `Found` on a disclosure / AI badge / caption disclosure card | `Disclosure found` |
| `Not found` | `Nothing found` |
| `Present, unverified` on the article-image card | `Credentials present, unverified` |
| `Weak` | `Weak byline` |
| `Could not check` | unchanged |

- [ ] **Step 2: Run** `npm run test:e2e` — expected: the edited tests fail on status text.

- [ ] **Step 3: Implement.** Add `STATUS_LABEL` to the destructure. Replace `STATUS_TEXT` with:

```js
  const STATUS_TEXT = {
    [STATUS.FOUND]: "Found", [STATUS.MISSING]: STATUS_LABEL.NOTHING_FOUND,
    [STATUS.INVALID]: STATUS_LABEL.INVALID, [STATUS.UNAVAILABLE]: STATUS_LABEL.COULD_NOT_CHECK, loading: "Checking…",
  };
```

Then set `statusText` explicitly in the builders:
- `cardsForArticle`: byline card `statusText: STATUS_LABEL.BYLINE_FOUND`; weak byline `card.statusText = "Weak byline"`; AI badge card `statusText: STATUS_LABEL.DISCLOSURE_FOUND`.
- `disclosureCard`: found branch `statusText: STATUS_LABEL.DISCLOSURE_FOUND`.
- `cardsForImages`: present cards `statusText: STATUS_LABEL.CREDENTIALS_PRESENT`.
- `cardsForYouTube`: entry cards and legacy marker card `statusText: STATUS_LABEL.LABEL_FOUND`.
- `cardsForPlatform`: account card `STATUS_LABEL.BYLINE_FOUND`; label card `STATUS_LABEL.LABEL_FOUND`; caption disclosure `STATUS_LABEL.DISCLOSURE_FOUND`.
- `setBadge`: the SIG condition becomes `c.statusText === STATUS_LABEL.CREDENTIALS_PRESENT` instead of `"Present, unverified"`.
- `summarise`: `c.statusText === "Weak"` becomes `c.statusText === "Weak byline"` (rewritten fully in Task 4 anyway).

- [ ] **Step 4: Run** `npm test` — expected: pass.
- [ ] **Step 5: Commit** — `git commit -am "popup: badges describe the evidence found"`

### Task 2: Anchors from the inspector

**Files:**
- Modify: `extension/inspect.js` (article, YouTube, platform return values)
- Modify: `extension/popup.js` (card builders copy `anchor` onto cards)

An anchor is `{ type: "text", text }` or `{ type: "image", url }`; no element references.

- [ ] **Step 1: Write the failing e2e test**

```js
test("cards carry Show on page for findings that exist on the page", async () => {
  const r = await checkPage(`${origin}/blog-with-images.html`, "page-blog-images-anchors");
  assert.ok(r[0].actions.includes("Show on page"), "byline card");
  assert.ok(r[1].actions.includes("Show on page"), "AI badge card");
  const signed = r.find(c => c.title.includes("Content Credentials embedded in an article image"));
  assert.ok(signed.actions.includes("Show on page"), "image card");
  const missing = r.find(c => c.title.startsWith("No explicit AI-use disclosure"));
  assert.ok(!missing.actions.includes("Show on page"), "nothing to show for an absence");
});
```

Note: `checkPage` in the e2e file currently does not return `actions`; add `actions: [...c.querySelectorAll('[data-field="actions"] button')].map(b => b.textContent),` to its evaluate mapping (the `cards` helper already has it).

- [ ] **Step 2: Run** `npm run test:e2e` — expected: fails, no "Show on page" action.

- [ ] **Step 3: inspect.js.** Article: `author.anchor = { type: "text", text: author.name }` when set; `aiBadge.anchor = { type: "text", text: aiBadge.text }`; add `disclosureAnchor: disclosure ? { type: "text", text: disclosure } : null` to the return. YouTube: each entry gets `anchor: { type: "text", text: label }`; `legacyMarkerAnchor: legacyMarker ? { type: "text", text: legacyMarker } : null`. Platform: each label gets `anchor: { type: "text", text: quote }`; `captionDisclosureAnchor` likewise. Images: anchors are built in the popup from `r.url`.

- [ ] **Step 4: popup.js.** In each builder put `anchor` on the card object (e.g. `{ ...evidence({...}), quote, anchor: r.author.anchor }`). In `renderCards`, before iterating `card.actions`, add:

```js
      const actions = f("actions");
      const allActions = [...(card.anchor ? [{ label: "Show on page", onClick: e => showOnPage(card.anchor, e.currentTarget) }] : []), ...(card.actions || [])];
```
and iterate `allActions`. `showOnPage` is written in Task 3; for this step add a stub `async function showOnPage() {}` so the test passes, then replace it in Task 3.

- [ ] **Step 5: Run** `npm test`; **Step 6: Commit** — `git commit -am "inspect: findings carry anchors; cards offer Show on page"`

### Task 3: highlight.js

**Files:**
- Create: `extension/highlight.js`
- Modify: `extension/popup.html` (add `<script src="highlight.js"></script>` after `pending.js`)
- Modify: `extension/popup.js` (`showOnPage`)
- Modify: `extension/popup.css` (nothing needed; overlay styles are inline in the page)
- Test: `tests/e2e.test.js`

- [ ] **Step 1: Failing e2e test**

```js
test("Show on page scrolls to the finding and outlines it briefly; unknown anchors report not visible", async () => {
  await target.goto(`${origin}/blog-with-images.html`);
  const popup = await openPopupFor(context, extId, target);
  await popup.click("#check-page"); await settle(popup);
  await popup.locator('#results-page .card', { hasText: "Pat Photographer" }).getByRole("button", { name: "Show on page" }).click();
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
```

- [ ] **Step 2: Run** — fails (`self.IsItAI.highlightOnPage` undefined).

- [ ] **Step 3: Create `extension/highlight.js`**

```js
// Runs inside the page via chrome.scripting.executeScript({ func }). Must stay self-contained:
// no references to anything outside this function. Draws a temporary overlay over the element
// that holds the finding; never edits the page's own nodes or styles.
self.IsItAI = self.IsItAI || {};
self.IsItAI.highlightOnPage = function highlightOnPage(anchor) {
  const ID = "isitai-highlight";
  document.getElementById(ID)?.remove();
  const norm = s => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
  let el = null;
  if (anchor?.type === "image") {
    el = [...document.images].find(i => (i.currentSrc || i.src) === anchor.url && visible(i)) || null;
  } else if (anchor?.type === "text" && anchor.text) {
    const want = norm(anchor.text);
    // Smallest visible element whose text contains the anchor: walk text nodes, pick the first match's parent.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n && !el; n = walker.nextNode()) {
      if (norm(n.textContent).includes(want) && n.parentElement && visible(n.parentElement)) el = n.parentElement;
    }
    if (!el) {
      // Anchor text spans several inline nodes: fall back to the smallest block whose text contains it.
      const blocks = [...document.body.querySelectorAll("p, li, h1, h2, h3, h4, span, div, figcaption, a")].filter(b => visible(b) && norm(b.textContent).includes(want));
      el = blocks.sort((a, b) => a.textContent.length - b.textContent.length)[0] || null;
    }
  }
  if (!el) return { found: false };
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  const box = document.createElement("div");
  box.id = ID;
  const place = () => {
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { position: "fixed", left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
  };
  Object.assign(box.style, { pointerEvents: "none", zIndex: "2147483647", border: "3px solid #4f46e5", borderRadius: "6px", boxShadow: "0 0 0 4px rgba(79,70,229,.25)", transition: "opacity .3s" });
  place();
  document.documentElement.append(box);
  const onScroll = () => place();
  addEventListener("scroll", onScroll, { passive: true });
  setTimeout(() => { box.style.opacity = "0"; setTimeout(() => { box.remove(); removeEventListener("scroll", onScroll); }, 300); }, 4000);
  return { found: true };
};
```

- [ ] **Step 4: popup.js `showOnPage`** (replace the stub):

```js
  async function showOnPage(anchor, button) {
    const label = button.textContent;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: self.IsItAI.highlightOnPage, args: [anchor] });
      if (!result?.found) { button.textContent = "Not visible on page"; setTimeout(() => { button.textContent = label; }, 3000); }
    } catch { button.textContent = "Could not reach the page"; setTimeout(() => { button.textContent = label; }, 3000); }
  }
```

- [ ] **Step 5: Run** `npm test`; **Step 6: Commit** — `git add -A extension tests && git commit -m "Show on page: temporary overlay on the finding"`

### Task 4: Structured Copy summary and honest one-line summary

**Files:**
- Modify: `extension/popup.js` (`summarise`, `showSummary`, `summaryText`, `copySummary`, `checkPage` passes meta)
- Test: `tests/e2e.test.js`, `tests/unit.test.js` (move `summaryText` to lib.js so it is unit-testable)

- [ ] **Step 1: Move `summaryText` to lib.js as `summaryText(cards, meta)`** where `meta = { title, url, checkedAt }` and cards are plain objects with `kind, status, statusText, title, quote, detail, sourceUrl, scope`. Failing unit test:

```js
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
```

Implementation in lib.js (export it):

```js
  /** Plain-text report for the clipboard. Sections are omitted when empty; quotes are clipped. */
  function summaryText(cards, meta = {}) {
    const clipQ = s => (s.length > 240 ? s.slice(0, 239) + "…" : s);
    const label = c => c.statusText || ({ found: "Found", missing: STATUS_LABEL.NOTHING_FOUND, invalid: STATUS_LABEL.INVALID, unavailable: STATUS_LABEL.COULD_NOT_CHECK })[c.status] || c.status;
    const line = (c, withLabel) => ["- " + [withLabel ? label(c) : null, c.title, c.quote ? `“${clipQ(c.quote)}”` : null, c.sourceUrl ? `Source: ${c.sourceUrl}` : null, c.scope ? `Applies to: ${c.scope}` : null].filter(Boolean).join(" · ")].join("");
    const groups = [
      ["Found", cards.filter(c => c.status === STATUS.FOUND || c.status === STATUS.INVALID), true],
      [STATUS_LABEL.NOTHING_FOUND, cards.filter(c => c.status === STATUS.MISSING), false],
      [STATUS_LABEL.COULD_NOT_CHECK, cards.filter(c => c.status === STATUS.UNAVAILABLE), false],
    ];
    const out = [`IsItAI check${meta.title ? ` · ${meta.title}` : ""}`];
    if (meta.url) out.push(meta.url);
    if (meta.checkedAt) out.push(`Checked ${meta.checkedAt}`);
    for (const [heading, list, withLabel] of groups) {
      if (!list.length) continue;
      out.push("", heading, ...list.map(c => line(c, withLabel)));
    }
    out.push("", "Absence of evidence is not evidence of human-only authorship. Generated by IsItAI, a local-first extension.");
    return out.join("\n");
  }
```

- [ ] **Step 2: popup.js.** Delete the old `summaryText`; add `summaryText` to the destructure. Keep `lastPageCards` and add `let lastPageMeta = {}`. `showSummary(cards, meta)` sets `lastPageMeta = meta || lastPageMeta`. In `checkPage` and the foundation's `runPending`, call `showSummary(cards, { title: tab.title || result?.title || "", url: tab.url })` (for `runPending`, `{ title: tab.title || "", url: tab.url }`). `copySummary` writes `summaryText(lastPageCards, { ...lastPageMeta, checkedAt: new Date().toISOString() })`. Remove the hand-off card from the copied text? No: hand-off cards have status unavailable and will appear under Could not check; filter them out with `cards.filter(c => c.statusText !== "Hand-off")` before calling `summaryText`.

- [ ] **Step 3: Rewrite `summarise`** so the one-liner uses labels and never says "Signed image":

```js
  function summarise(cards) {
    const found = cards.filter(c => c.status === STATUS.FOUND || c.status === STATUS.INVALID || c.statusText === "Weak byline");
    if (!found.length) {
      return cards.some(c => c.status === STATUS.UNAVAILABLE) ? "Could not check this page fully" : "No byline, disclosure or credentials found";
    }
    const short = c => c.title
      .replace(/^Published byline: /, "Byline: ")
      .replace(/^(YouTube|Instagram|Facebook|Threads|TikTok|Pinterest|LinkedIn) label: /, "$1: ")
      .replace(/^(Instagram|Facebook|Threads|TikTok|Pinterest|LinkedIn|X|Vimeo) account: /, "Account: ")
      .replace(/^Explicit AI-use disclosure in .*/, "AI-use disclosure")
      .replace(/^Content Credentials embedded in an article image$/, STATUS_LABEL.CREDENTIALS_PRESENT);
    return found.slice(0, 3).map(short).join(" · ") + (found.length > 3 ? ` · +${found.length - 3} more` : "");
  }
```

- [ ] **Step 4: e2e** — in the "blog with article images" test add `assert.match(await popup.textContent("#summary-page-text"), /Credentials present, unverified/)` (convert that test to open the popup directly like the auto-run test does, since `checkPage` closes it), and in the auto-run test read the clipboard via `popup.evaluate(() => navigator.clipboard.readText())` after clicking Copy; assert it contains `"Found\n- Byline found · Published byline: Jane Writer"` and `"Absence of evidence"`. If clipboard read is denied in headless Chromium, grant it with `context.grantPermissions(["clipboard-read", "clipboard-write"])` in `test.before`.

- [ ] **Step 5: Run** `npm test`; **Step 6: Commit** — `git commit -am "Copy summary: structured report with sources, scopes and unchecked items"`

### Task 5: How to use panel line

**Files:** `extension/popup.html`

- [ ] Add to the `howto-labels` list, before the Unknown entry: `<div><dt><span class="status" data-status="found">Badge</span></dt><dd>The small badge on each card (Byline found, Disclosure found, Credentials present, Signature valid…) names the evidence found. It is never a judgement about the content.</dd></div>`. Run `npm test`, commit `"howto: explain evidence badges"`.

### Task 6: Final check

- [ ] `npm test` passes. `git log` shows the commits above on your branch. Report the branch name and any test you had to change beyond the table in Task 1.
