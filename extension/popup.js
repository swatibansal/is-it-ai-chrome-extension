// Popup controller: tabs, user-triggered checks, and evidence rendering.
// All extracted text is rendered as text; links are shown only when they are http(s).
(() => {
  "use strict";
  const { KIND, STATUS, STATUS_LABEL, safeHttpUrl, isRestrictedUrl, parseYouTubeUrl, isSingleUrl, parseYouTubeWatchHtml, detectC2PA, describeSourceType, platformById, evidence, explainPageError, isPendingActionable, summaryText } = self.ContentEvidence;

  const VERIFY_URL = "https://verify.contentauthenticity.org/";
  const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
  const $ = sel => document.querySelector(sel);

  const KIND_SLUG = {
    [KIND.SIGNED]: "signed", [KIND.PLATFORM]: "platform", [KIND.DETECTOR]: "detector",
    [KIND.UNKNOWN]: "unknown", [KIND.ATTRIBUTION]: "attribution",
  };
  // Fallback badge per machine state. Page-check cards set statusText explicitly from STATUS_LABEL;
  // the MISSING fallback stays "Not found" until the Image tab (workstream 3) adopts the vocabulary.
  const STATUS_TEXT = {
    [STATUS.FOUND]: "Found", [STATUS.MISSING]: STATUS_LABEL.NOTHING_FOUND,
    [STATUS.INVALID]: STATUS_LABEL.INVALID, [STATUS.UNAVAILABLE]: STATUS_LABEL.COULD_NOT_CHECK, loading: "Checking…",
  };

  // ---- Rendering -----------------------------------------------------------------
  function renderCards(list, cards) {
    const tpl = $("#card-template");
    list.replaceChildren();
    for (const card of cards) {
      const node = tpl.content.firstElementChild.cloneNode(true);
      const f = name => node.querySelector(`[data-field="${name}"]`);
      f("kind").textContent = card.kind;
      f("kind").dataset.kind = KIND_SLUG[card.kind] || "unknown";
      f("status").textContent = card.statusText || STATUS_TEXT[card.status] || card.status;
      f("status").dataset.status = card.status;
      f("title").textContent = card.title;
      const detail = f("detail");
      if (card.quote) {
        const q = document.createElement("q");
        q.textContent = card.quote;
        detail.append(q);
        if (card.detail) detail.append(" " + card.detail);
      } else {
        detail.textContent = card.detail || "";
      }
      const sourceRow = f("source-row");
      if (card.sourceLabel || card.sourceUrl) {
        const dd = f("source");
        if (card.sourceUrl) {
          const a = document.createElement("a");
          a.href = card.sourceUrl; a.target = "_blank"; a.rel = "noopener noreferrer";
          a.textContent = card.sourceLabel || hostOf(card.sourceUrl);
          a.title = card.sourceUrl;
          dd.append(a);
        } else {
          dd.textContent = card.sourceLabel;
        }
      } else {
        sourceRow.hidden = true;
      }
      const scopeRow = f("scope-row");
      if (card.scope) f("scope").textContent = card.scope; else scopeRow.hidden = true;
      const actions = f("actions");
      const allActions = [...(card.anchor ? [{ label: "Show on page", onClick: e => showOnPage(card.anchor, e.currentTarget) }] : []), ...(card.actions || [])];
      for (const action of allActions) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "btn btn-ghost btn-small"; b.textContent = action.label;
        b.addEventListener("click", action.onClick);
        actions.append(b);
      }
      list.append(node);
    }
  }
  function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } }
  function setBusy(button, list, busy, label) {
    button.disabled = busy;
    list.setAttribute("aria-busy", String(busy));
    if (busy) {
      button.dataset.label = button.textContent;
      button.replaceChildren(Object.assign(document.createElement("span"), { className: "spinner", ariaHidden: "true" }), document.createTextNode(label || "Checking…"));
    } else if (button.dataset.label) {
      button.textContent = button.dataset.label;
    }
  }
  const openTab = url => chrome.tabs.create({ url });

  // ---- Shared cards --------------------------------------------------------------
  const notProof = "Absence of a disclosure is not evidence of human-only authorship.";

  function authorshipUnknownCard(detail) {
    return evidence({ kind: KIND.ATTRIBUTION, status: STATUS.MISSING, statusText: STATUS_LABEL.NOTHING_FOUND, title: "Authorship unknown",
      detail: detail || "No source evidence was available for who published this." });
  }
  function disclosureCard({ line, anchor, sourceUrl, sourceLabel, scope, where, checkedNote }) {
    if (line) {
      return { ...evidence({ kind: KIND.PLATFORM, status: STATUS.FOUND, statusText: STATUS_LABEL.DISCLOSURE_FOUND, title: `Explicit AI-use disclosure in ${where}`,
        sourceUrl, sourceLabel, scope }), quote: line, anchor: anchor || null };
    }
    return evidence({ kind: KIND.UNKNOWN, status: STATUS.MISSING, statusText: STATUS_LABEL.NOTHING_FOUND, title: `No explicit AI-use disclosure in ${where}`,
      detail: `${checkedNote || ""} ${notProof}`.trim(), sourceUrl, sourceLabel, scope });
  }

  // ---- This page -----------------------------------------------------------------
  async function describeTarget() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.url && !isRestrictedUrl(tab.url)) {
        const pf = self.ContentEvidence.detectPlatform(tab.url);
        $("#page-target").textContent = pf
          ? `Checks this ${pf.name} ${pf.noun} for the account and ${pf.hasLabels ? `${pf.name}'s AI label` : "a disclosure"}. Nothing leaves your browser.`
          : `Checks ${hostOf(tab.url)} for a byline and an explicit AI-use disclosure. Nothing leaves your browser.`;
      } else if (tab?.url) {
        $("#page-target").textContent = "Chrome does not let extensions read this page. Switch to an article or YouTube video.";
      }
    } catch { /* keep default hint */ }
  }

  const MIN_READABLE = 400;

  function cardsForArticle(r) {
    const cards = [];
    const pageUrl = safeHttpUrl(r.canonicalUrl) || safeHttpUrl(r.pageUrl);
    if (r.author?.name) {
      const card = evidence({ kind: KIND.ATTRIBUTION, status: STATUS.FOUND, statusText: STATUS_LABEL.BYLINE_FOUND, title: `Published byline: ${r.author.name}`,
        detail: `From the ${r.author.via}. A byline is an attribution by the publisher, not proof of how the text was produced.`,
        sourceUrl: safeHttpUrl(r.author.url) || pageUrl,
        sourceLabel: safeHttpUrl(r.author.url) ? "Author profile" : "This page",
        scope: `This ${r.scopeName}` });
      if (r.author.weak) {
        card.statusText = "Weak byline";
        card.detail = `From the ${r.author.via}. This is ${r.author.weak}, so it does not identify who wrote the text.`;
      }
      card.actions = [{ label: "Why a byline isn't proof", onClick: () => showHelp(true, "#labels-help") }];
      card.anchor = r.author.anchor || null;
      cards.push(card);
    } else {
      cards.push(authorshipUnknownCard(`No byline, author link, or article metadata was found in the ${r.scopeName}.`));
    }
    if (r.aiBadge) {
      cards.push({ ...evidence({ kind: KIND.PLATFORM, status: STATUS.FOUND, statusText: STATUS_LABEL.DISCLOSURE_FOUND, title: "Publisher AI badge next to the byline",
        detail: `A ${r.aiBadge.via}. The publisher marks this piece as involving AI but the badge does not say how much.`,
        sourceUrl: pageUrl, sourceLabel: "This page", scope: `This ${r.scopeName}, as marked by the publisher` }), quote: r.aiBadge.text, anchor: r.aiBadge.anchor || null });
    }
    if (!r.disclosure && r.textLength < MIN_READABLE) {
      cards.push(evidence({ kind: KIND.UNKNOWN, status: STATUS.UNAVAILABLE, title: `Only ${r.textLength.toLocaleString()} characters of this page were readable`,
        detail: "A paywall, consent screen, or app shell is probably hiding the article. Dismiss it or scroll to the text, then check again.",
        sourceUrl: pageUrl, sourceLabel: "This page" }));
    } else {
      cards.push(disclosureCard({
        line: r.disclosure, anchor: r.disclosureAnchor, sourceUrl: pageUrl, sourceLabel: "This page", where: `the ${r.scopeName} text`,
        scope: r.disclosure ? `The whole ${r.scopeName}, as stated by the publisher` : "",
        checkedNote: `Checked ${r.textLength.toLocaleString()} characters of visible ${r.scopeName} text for a labelled disclosure.`,
      }));
    }
    return cards;
  }

  // Runs inside the page: fetches candidate images and looks for a C2PA manifest store.
  // Needs lib.js to have been injected into this tab's isolated world already.
  async function scanImagesInPage(urls) {
    const detect = self.ContentEvidence?.detectC2PA;
    if (!detect) return urls.map(url => ({ url, error: "detector unavailable" }));
    const MAX = 15 * 1024 * 1024;
    return Promise.all(urls.map(async url => {
      const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        const res = await fetch(url, { mode: "cors", credentials: "omit", cache: "force-cache", signal: ctrl.signal });
        if (!res.ok) return { url, error: `HTTP ${res.status}` };
        const len = Number(res.headers.get("content-length") || 0);
        if (len > MAX) return { url, error: "too large" };
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.length > MAX) return { url, error: "too large" };
        return { url, ...detect(bytes) };
      } catch (err) {
        return { url, error: err?.name === "AbortError" ? "timed out" : "blocked by the image host (cross-site)" };
      } finally { clearTimeout(timer); }
    }));
  }

  function cardsForImages(results, scopeName) {
    const present = results.filter(r => r.present);
    const unreadable = results.filter(r => r.error);
    const cards = present.map(r => ({ ...evidence({ kind: KIND.SIGNED, status: STATUS.UNAVAILABLE, statusText: STATUS_LABEL.CREDENTIALS_PRESENT,
      title: "Content Credentials embedded in an article image",
      detail: `A C2PA manifest store was found (${r.how}). Validate the signature with Content Credentials Verify before relying on its claims.`,
      sourceUrl: r.url, sourceLabel: "Image file", scope: `This image only, not the ${scopeName} text` }),
      anchor: { type: "image", url: r.url },
      actions: [{ label: "Open Content Credentials Verify", onClick: () => openTab(VERIFY_URL) }] }));
    if (!present.length) {
      const checked = results.length - unreadable.length;
      cards.push(evidence({ kind: KIND.UNKNOWN, status: checked ? STATUS.MISSING : STATUS.UNAVAILABLE,
        statusText: checked ? STATUS_LABEL.NOTHING_FOUND : STATUS_LABEL.COULD_NOT_CHECK,
        title: checked ? `No Content Credentials in ${checked} ${checked === 1 ? "image" : "images"} checked` : "Article images could not be checked",
        detail: (unreadable.length ? `${unreadable.length} ${unreadable.length === 1 ? "image was" : "images were"} unreadable (${[...new Set(unreadable.map(u => u.error))].join("; ")}). ` : "")
          + "Platforms often strip credentials on upload, so this says nothing about how the images were made.",
        scope: `Images in this ${scopeName}` }));
    }
    return cards;
  }

  function cardsForYouTube(r) {
    const url = safeHttpUrl(r.canonicalUrl) || safeHttpUrl(r.pageUrl);
    const noun = r.videoKind === "shorts" ? "Short" : "video";
    const helpAction = helpUrl => (helpUrl ? [{ label: "What this label means", onClick: () => openTab(helpUrl) }] : []);

    if (r.entries?.length) {
      return r.entries.map(e => {
        const isAI = e.type === "ai", isDub = e.type === "dubbed";
        return { ...evidence({ kind: KIND.PLATFORM, status: STATUS.FOUND, statusText: STATUS_LABEL.LABEL_FOUND, title: `YouTube label: ${e.label}`,
          detail: isAI
            ? `Shown by YouTube under “How this was made” because the uploader disclosed altered or synthetic content. It does not say which tool was used or how much of the ${noun} is generated.`
            : isDub
              ? "Shown by YouTube under “How this was made”. This entry covers dubbed audio tracks, not the original sound or visuals."
              : "Shown by YouTube under “How this was made”.",
          sourceUrl: url, sourceLabel: `${noun[0].toUpperCase() + noun.slice(1)} on YouTube`,
          scope: isAI
            ? `The whole ${noun}. YouTube does not mark a segment, so the label applies to all of it.`
            : isDub ? "Audio tracks in some languages only. The original video is not covered by this entry." : `This ${noun}, as stated by YouTube.` }),
          quote: e.description || "", anchor: e.anchor || null, actions: helpAction(e.helpUrl) };
      });
    }
    if (r.legacyMarker) {
      return [{ ...evidence({ kind: KIND.PLATFORM, status: STATUS.FOUND, statusText: STATUS_LABEL.LABEL_FOUND, title: "YouTube disclosure label is visible",
        detail: "Shown by YouTube in the video details.", sourceUrl: url, sourceLabel: `${noun[0].toUpperCase() + noun.slice(1)} on YouTube`,
        scope: `The whole ${noun}. YouTube does not mark a segment, so the label applies to all of it.` }), quote: r.legacyMarker, anchor: r.legacyMarkerAnchor || null }];
    }
    if (!r.descriptionLoaded) {
      return [evidence({ kind: KIND.UNKNOWN, status: STATUS.UNAVAILABLE, title: `The ${noun}'s description has not loaded`,
        detail: r.videoKind === "shorts"
          ? "Wait for the Short to load (or open the ⋮ menu and choose Description), then check again."
          : "Wait for the title and description to appear, then check again.",
        sourceUrl: url, sourceLabel: `${noun[0].toUpperCase() + noun.slice(1)} on YouTube` })];
    }
    return [evidence({ kind: KIND.UNKNOWN, status: STATUS.MISSING, statusText: STATUS_LABEL.NOTHING_FOUND, title: `No “How this was made” label on this ${noun}`,
      detail: `YouTube adds that section to the description when the uploader discloses altered or synthetic content. None is attached to this ${noun}, including in the collapsed part of the description. ${notProof}`,
      sourceUrl: url, sourceLabel: `${noun[0].toUpperCase() + noun.slice(1)} on YouTube` })];
  }

  // ---- Summary line, clipboard copy, toolbar badge ---------------------------
  let lastPageCards = [], lastPageMeta = {};
  // One line of what was found, in badge vocabulary. A presence-only C2PA hit is never called "signed".
  function summarise(cards) {
    // Hand-off cards are offers, not checks, so they never count as "could not check".
    const real = cards.filter(c => c.statusText !== "Hand-off");
    const found = real.filter(c => c.status === STATUS.FOUND || c.status === STATUS.INVALID || c.statusText === "Weak byline" || c.statusText === STATUS_LABEL.CREDENTIALS_PRESENT);
    if (!found.length) {
      const imageOnly = real.length > 0 && real.every(c => c.scope === "This image file");
      if (real.some(c => c.status === STATUS.UNAVAILABLE)) return imageOnly ? "Could not check this image" : "Could not check this page fully";
      return imageOnly ? "No Content Credentials in this image" : "No byline, disclosure or credentials found";
    }
    // A disclosure that covers only part of the piece says so in the one-liner too.
    const narrow = c => (/^Explicit AI-use disclosure in / .test(c.title) && /\bonly\b/i.test(c.scope || "")) ? ` (${c.scope.charAt(0).toLowerCase() + c.scope.slice(1)})` : "";
    const short = c => c.title
      .replace(/^Published byline: /, "Byline: ")
      .replace(/^(YouTube|Instagram|Facebook|Threads|TikTok|Pinterest|LinkedIn) label: /, "$1: ")
      .replace(/^(Instagram|Facebook|Threads|TikTok|Pinterest|LinkedIn|X|Vimeo) account: /, "Account: ")
      .replace(/^Explicit AI-use disclosure in .*/, "AI-use disclosure")
      .replace(/^Content Credentials embedded in an article image$/, STATUS_LABEL.CREDENTIALS_PRESENT) + narrow(c);
    return found.slice(0, 3).map(short).join(" · ") + (found.length > 3 ? ` · +${found.length - 3} more` : "");
  }
  function showSummary(cards, meta) {
    lastPageCards = cards;
    lastPageMeta = meta || lastPageMeta;
    const box = $("#summary-page"); box.hidden = false;
    $("#summary-page-text").textContent = summarise(cards);
    const copy = $("#copy-page"); copy.textContent = "Copy summary"; copy.disabled = false;
  }
  // The report is built only from text already on the cards; nothing is fetched. Hand-off cards
  // (a pointer to a second-opinion site) are not findings, so they are left out.
  async function copySummary() {
    const button = $("#copy-page");
    try {
      const report = summaryText(lastPageCards.filter(c => c.statusText !== "Hand-off"), { ...lastPageMeta, checkedAt: new Date().toISOString() });
      await navigator.clipboard.writeText(report);
      button.textContent = "Copied";
    } catch {
      button.textContent = "Copy failed";
    }
    setTimeout(() => { button.textContent = "Copy summary"; }, 1800);
  }
  // Badge: AI = disclosure or AI label found, SIG = signed image, ! = invalid, · = nothing found.
  async function setBadge(tabId, cards) {
    if (!tabId || !chrome.action?.setBadgeText) return;
    let text = "·", color = "#6b7280";
    if (cards.some(c => c.status === STATUS.INVALID)) { text = "!"; color = "#b91c1c"; }
    else if (cards.some(c => c.kind === KIND.PLATFORM && c.status === STATUS.FOUND)) { text = "AI"; color = "#4f46e5"; }
    else if (cards.some(c => c.kind === KIND.SIGNED && (c.status === STATUS.FOUND || c.statusText === STATUS_LABEL.CREDENTIALS_PRESENT))) { text = "SIG"; color = "#15803d"; }
    else if (cards.every(c => c.status === STATUS.UNAVAILABLE)) { text = ""; }
    try {
      await chrome.action.setBadgeBackgroundColor({ tabId, color });
      await chrome.action.setBadgeText({ tabId, text });
      await chrome.action.setTitle({ tabId, title: "IsItAI: check this page" });
    } catch { /* badge is cosmetic */ }
  }

  // ---- Show on page ------------------------------------------------------------------
  // Injects highlight.js's self-contained function into the active tab with the card's anchor.
  async function showOnPage(anchor, button) {
    const label = button.textContent;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: self.IsItAI.highlightOnPage, args: [anchor] });
      if (!result?.found) { button.textContent = "Not visible on page"; setTimeout(() => { button.textContent = label; }, 3000); }
    } catch { button.textContent = "Could not reach the page"; setTimeout(() => { button.textContent = label; }, 3000); }
  }

  // ---- Social and video platforms -----------------------------------------------
  // Runs in the page: collects every text node and attribute that looks like a platform label,
  // with its ancestry, so real markup can be shared with the developer for tuning.
  function collectPlatformDiagnostic(chipSrc, sheetSrc) {
    const chip = chipSrc ? new RegExp(chipSrc, "i") : null, sheet = sheetSrc ? new RegExp(sheetSrc, "i") : null;
    const chain = el => { const c = []; let n = el; while (n && n !== document.body && c.length < 7) { c.push(n.tagName.toLowerCase() + (n.id ? "#" + n.id : "") + (n.getAttribute("role") ? "[role=" + n.getAttribute("role") + "]" : "") + (n.dataset?.e2e ? "[data-e2e=" + n.dataset.e2e + "]" : "")); n = n.parentElement; } return c.join(" < "); };
    const hits = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n && hits.length < 40; n = walker.nextNode()) {
      const t = n.textContent.trim().replace(/\s+/g, " ");
      if (!t || t.length > 300) continue;
      if (/\bAI\b|artificial intelligence|Content Credentials|synthetic/i.test(t) || (chip && chip.test(t)) || (sheet && sheet.test(t))) {
        hits.push({ text: t.slice(0, 200), visible: !!n.parentElement?.offsetParent, path: chain(n.parentElement) });
      }
    }
    for (const el of document.querySelectorAll("[aria-label], [title], img[alt]")) {
      const v = (el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt") || "").trim();
      if (v && /\bAI\b|Content Credentials|Cr\b/i.test(v) && hits.length < 60) hits.push({ attr: v.slice(0, 200), path: chain(el) });
    }
    const links = [...document.querySelectorAll("header a[href], article a[href]")].map(a => a.getAttribute("href")).filter(Boolean).slice(0, 15);
    return { url: location.origin + location.pathname, title: document.title, hits, links, textLength: document.body.innerText.length };
  }

  async function copyPlatformDiagnostic(tabId, platformId, button) {
    const def = platformById(platformId);
    try {
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: collectPlatformDiagnostic, args: [def?.chip?.source || null, def?.sheet?.source || null] });
      const text = `IsItAI diagnostic\nplatform: ${platformId}\n${JSON.stringify(result, null, 1)}`;
      await navigator.clipboard.writeText(text);
      button.textContent = "Diagnostic copied";
    } catch (err) {
      button.textContent = `Could not copy (${err?.message || "error"})`;
    }
  }

  function cardsForPlatform(r, tabId) {
    const url = safeHttpUrl(r.canonicalUrl) || safeHttpUrl(r.pageUrl);
    const cards = [];
    const diag = { label: "Copy page diagnostic", onClick: e => copyPlatformDiagnostic(tabId, r.platform, e.currentTarget) };
    if (r.loginWall) {
      cards.push({ ...evidence({ kind: KIND.UNKNOWN, status: STATUS.UNAVAILABLE, title: `${r.platformName} is showing a login screen`,
        detail: `Log in to ${r.platformName} and check again. Labels and accounts are only visible to signed-in users.`, sourceUrl: url, sourceLabel: `${r.noun} on ${r.platformName}` }) });
      return cards;
    }
    if (r.account) {
      const name = r.account.displayName && r.account.displayName.toLowerCase() !== r.account.handle.toLowerCase() ? `${r.account.displayName} (@${r.account.handle})` : `@${r.account.handle}`;
      cards.push(evidence({ kind: KIND.ATTRIBUTION, status: STATUS.FOUND, statusText: STATUS_LABEL.BYLINE_FOUND, title: `${r.platformName} account: ${name}`,
        detail: `From ${r.account.via}. The account that posted this is the attribution; it says nothing about how the ${r.noun} was made.`,
        sourceUrl: safeHttpUrl(r.account.profileUrl) || url, sourceLabel: safeHttpUrl(r.account.profileUrl) ? "Account profile" : `${r.noun} on ${r.platformName}`, scope: `This ${r.noun}` }));
    } else {
      cards.push(authorshipUnknownCard(`No account link was found on this ${r.platformName} ${r.noun} in the current view.`));
    }
    if (r.labels?.length) {
      const chip = r.labels.find(l => l.via === "label shown on the post") || r.labels[0];
      const sheet = r.labels.find(l => l !== chip && l.via === "platform explanation text");
      cards.push({ ...evidence({ kind: KIND.PLATFORM, status: STATUS.FOUND, statusText: STATUS_LABEL.LABEL_FOUND, title: `${r.platformName} label: ${chip.quote}`,
        detail: (sheet ? "" : `${r.platformName} applies this when the creator discloses AI use or when the file carried AI-generation metadata (C2PA/IPTC). Open the label to see which.`) + " Shown from the " + chip.via + ".",
        sourceUrl: url, sourceLabel: `${r.noun[0].toUpperCase() + r.noun.slice(1)} on ${r.platformName}`,
        scope: `This ${r.noun}${chip.scope === "page" ? " or another item visible on this page" : ""}` }),
        quote: sheet ? sheet.quote : "", anchor: chip.anchor || null });
    } else if (r.hasLabels) {
      cards.push({ ...evidence({ kind: KIND.UNKNOWN, status: STATUS.MISSING, statusText: STATUS_LABEL.NOTHING_FOUND, title: `No ${r.platformName} AI label in the current view`,
        detail: `${r.platformName} shows its label ${r.where}. None was found in the rendered page. ${notProof} If the label is visible and this still says missing, use “Copy page diagnostic” and share it so the reader can be tuned.`,
        sourceUrl: url, sourceLabel: `${r.noun[0].toUpperCase() + r.noun.slice(1)} on ${r.platformName}` }), actions: [diag] });
    } else {
      cards.push(evidence({ kind: KIND.UNKNOWN, status: STATUS.UNAVAILABLE, statusText: "No label system", title: `${r.platformName} has no AI label`,
        detail: r.note || `${r.platformName} does not label AI-generated media.`, sourceUrl: url, sourceLabel: `${r.noun[0].toUpperCase() + r.noun.slice(1)} on ${r.platformName}` }));
    }
    if (r.captionDisclosure) {
      cards.push({ ...evidence({ kind: KIND.PLATFORM, status: STATUS.FOUND, statusText: STATUS_LABEL.DISCLOSURE_FOUND, title: "Creator's disclosure in the caption",
        sourceUrl: url, sourceLabel: `${r.noun[0].toUpperCase() + r.noun.slice(1)} on ${r.platformName}`, scope: `This ${r.noun}, as stated by the creator` }), quote: r.captionDisclosure, anchor: r.captionDisclosureAnchor || null });
    }
    return cards;
  }

  async function checkPage() {
    const button = $("#check-page"), list = $("#results-page");
    $("#summary-page").hidden = true;
    setBusy(button, list, true);
    renderCards(list, [evidence({ kind: KIND.UNKNOWN, status: "loading", title: "Reading the current tab…" })]);
    let tab;
    try {
      await describeTarget();
      [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) throw new Error("No active tab");
      if (isRestrictedUrl(tab.url)) throw new Error("Cannot access this page");
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["lib.js", "inspect.js"] });
      if (!result || typeof result !== "object") throw new Error("The page returned no result");
      if (result.type === "youtube" || result.type === "platform") {
        const cards = result.type === "youtube" ? cardsForYouTube(result) : cardsForPlatform(result, tab.id);
        renderCards(list, cards); showSummary(cards, { title: tab.title || result.title || "", url: tab.url }); setBadge(tab.id, cards);
        return;
      }
      let cards = cardsForArticle(result);
      renderCards(list, cards);
      if (result.imageCandidates?.length) {
        renderCards(list, [...cards, evidence({ kind: KIND.SIGNED, status: "loading", title: `Checking ${result.imageCandidates.length} article ${result.imageCandidates.length === 1 ? "image" : "images"} for Content Credentials…` })]);
        const [{ result: images }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: scanImagesInPage, args: [result.imageCandidates] });
        cards = [...cards, ...cardsForImages(images || [], result.scopeName)];
        renderCards(list, cards);
      }
      showSummary(cards, { title: tab.title || result.title || "", url: tab.url }); setBadge(tab.id, cards);
    } catch (err) {
      renderCards(list, [evidence({ kind: KIND.UNKNOWN, status: STATUS.UNAVAILABLE, title: "This page could not be checked",
        detail: explainPageError(err?.message, tab?.url) })]);
    } finally {
      setBusy(button, list, false);
      button.textContent = "Check again";
    }
  }

  // Auto-run: clicking the toolbar icon is already the user gesture activeTab needs,
  // so check the page as soon as the popup opens when the tab is checkable.
  let autoRan = false;
  async function autoRunIfPossible() {
    if (autoRan || $("#panel-page").hidden) return;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.url || isRestrictedUrl(tab.url)) return;
      autoRan = true;
      await checkPage();
    } catch { /* leave the manual button */ }
  }

  // ---- Link ----------------------------------------------------------------------
  const YT_ORIGIN = "https://www.youtube.com/*";
  const openAction = (label, url) => ({ label, onClick: () => openTab(url) });

  async function checkLink() {
    const list = $("#results-link"), button = $("#check-link");
    const input = $("#link-input").value.trim();
    if (!input) {
      renderCards(list, [evidence({ kind: KIND.UNKNOWN, status: STATUS.UNAVAILABLE, title: "Nothing to check", detail: "Paste a link first." })]);
      $("#link-input").focus();
      return;
    }
    if (!isSingleUrl(input)) {
      renderCards(list, [evidence({ kind: KIND.UNKNOWN, status: STATUS.UNAVAILABLE, title: "That is not a web link",
        detail: "Paste one http(s) URL. Text is not checked: it carries no source, so nothing about it can be verified." })]);
      return;
    }
    const yt = parseYouTubeUrl(input);
    if (!yt) {
      renderCards(list, [{ ...evidence({ kind: KIND.UNKNOWN, status: STATUS.UNAVAILABLE, title: "Only YouTube links are checked here",
        detail: "Open the page in a new tab, then use “This page” to read its byline, disclosures and image credentials.",
        sourceUrl: safeHttpUrl(input), sourceLabel: hostOf(input) }), actions: [openAction("Open in a new tab", safeHttpUrl(input))] }]);
      return;
    }
    const what = yt.kind === "shorts" ? "Short" : yt.kind === "live" ? "live stream" : "video";
    setBusy(button, list, true, "Checking…");
    renderCards(list, [evidence({ kind: KIND.PLATFORM, status: "loading", title: `Reading the ${what}'s page on YouTube…` })]);
    try {
      // Permission is requested inside the click, so Chrome shows its prompt once.
      const granted = await chrome.permissions.contains({ origins: [YT_ORIGIN] }) || await chrome.permissions.request({ origins: [YT_ORIGIN] });
      if (!granted) {
        renderCards(list, [{ ...evidence({ kind: KIND.PLATFORM, status: STATUS.UNAVAILABLE, statusText: "Needs permission", title: `YouTube ${what} link recognised`,
          detail: "Without permission to contact youtube.com the label cannot be read here. Open the video and use “This page” instead.",
          sourceUrl: yt.canonicalUrl, sourceLabel: "Video on YouTube", scope: `The whole ${what}` }), actions: [openAction("Open video in a new tab", yt.canonicalUrl)] }]);
        return;
      }
      const watchUrl = `https://www.youtube.com/watch?v=${yt.id}`;
      const res = await fetch(watchUrl, { credentials: "omit", cache: "no-store" });
      if (!res.ok) throw new Error(`YouTube answered HTTP ${res.status}`);
      const parsed = parseYouTubeWatchHtml(await res.text());
      if (!parsed.isWatchPage) {
        renderCards(list, [{ ...evidence({ kind: KIND.UNKNOWN, status: STATUS.UNAVAILABLE, title: "YouTube did not return the video page",
          detail: "A consent screen or an unavailable video was returned instead. Open the video in a tab and use “This page”.",
          sourceUrl: yt.canonicalUrl, sourceLabel: "Video on YouTube" }), actions: [openAction("Open video in a new tab", yt.canonicalUrl)] }]);
        return;
      }
      const cards = cardsForYouTube({ type: "youtube", canonicalUrl: yt.canonicalUrl, pageUrl: watchUrl, videoKind: yt.kind,
        entries: parsed.entries, sectionFound: parsed.entries.length > 0, legacyMarker: null, descriptionLoaded: true });
      if (parsed.title) cards.unshift(evidence({ kind: KIND.ATTRIBUTION, status: STATUS.FOUND, statusText: "Video found", title: `Video: ${parsed.title}`,
        detail: "Title as published on YouTube. The uploader's channel is the attribution; open the video to see it.",
        sourceUrl: yt.canonicalUrl, sourceLabel: "Video on YouTube", scope: `This ${what}` }));
      cards[cards.length - 1].actions = [...(cards[cards.length - 1].actions || []), openAction("Open video", yt.canonicalUrl)];
      renderCards(list, cards);
    } catch (err) {
      renderCards(list, [{ ...evidence({ kind: KIND.UNKNOWN, status: STATUS.UNAVAILABLE, title: "The link could not be checked",
        detail: `${err?.message || "Unknown error"}. Open the video in a tab and use “This page”.`,
        sourceUrl: yt.canonicalUrl, sourceLabel: "Video on YouTube" }), actions: [openAction("Open video in a new tab", yt.canonicalUrl)] }]);
    } finally {
      setBusy(button, list, false);
    }
  }

  // ---- Image ---------------------------------------------------------------------
  const ACTION_WORDS = {
    "c2pa.created": "Created", "c2pa.edited": "Edited", "c2pa.opened": "Opened", "c2pa.placed": "Placed an ingredient",
    "c2pa.color_adjustments": "Colour adjusted", "c2pa.cropped": "Cropped", "c2pa.resized": "Resized", "c2pa.filtered": "Filtered",
    "c2pa.converted": "Converted", "c2pa.published": "Published", "c2pa.transcoded": "Transcoded", "c2pa.drawing": "Drawn",
    "c2pa.orientation": "Rotated or flipped", "c2pa.removed": "Removed an ingredient", "c2pa.repackaged": "Repackaged", "c2pa.unknown": "Unknown action",
  };
  const actionWord = a => ACTION_WORDS[a] || a.replace(/^c2pa\./, "").replace(/_/g, " ");

  // source = { label, name, mime, url } describes where the bytes came from: a dropped file
  // ({ label: "C.jpg (local file)", url: null }) or a fetched image ({ label: "photo.jpg from cdn.example", url }).
  function cardsForVerifiedImage(v, source) {
    const signer = v.signer?.issuer || v.signer?.commonName || "an unnamed signer";
    const when = v.signer?.time ? ` on ${new Date(v.signer.time).toLocaleString()}` : "";
    const gen = v.claimGenerator ? ` Recorded by ${v.claimGenerator}.` : "";
    const meta = { sourceLabel: source.label, sourceUrl: source.url, scope: "This image file" };
    const cards = [];
    if (v.validationState === "Invalid" || v.failures?.length) {
      cards.push(evidence({ kind: KIND.SIGNED, status: STATUS.INVALID, statusText: STATUS_LABEL.INVALID, title: "Content Credentials are invalid",
        detail: `The signature or the signed data does not check out (${v.failures.map(f => f.code).join(", ") || "validation failed"}). The file may have been altered after signing, or the credentials were tampered with. Treat every recorded claim as unverified.`,
        ...meta }));
    } else {
      const trusted = v.validationState === "Trusted";
      cards.push(evidence({ kind: KIND.SIGNED, status: STATUS.FOUND, statusText: trusted ? STATUS_LABEL.SIGNER_TRUSTED : STATUS_LABEL.SIGNATURE_VALID,
        title: trusted ? `Content Credentials verified, signed by ${signer}` : `Content Credentials signed by ${signer}`,
        detail: (trusted
          ? `The signature is valid${when} and the signer is on the loaded trust list, so the recorded claims below are authenticated.`
          : `The signature is valid${when}, so the claims below have not been altered since signing. No trust list is loaded, so the signer's identity is as stated in its certificate and has not been checked against a known list.`) + gen
          + (v.signer?.revoked ? " The signing certificate has been revoked." : ""),
        ...meta }));
    }
    if (v.actions?.length) {
      const lines = v.actions.slice(0, 8).map(a => {
        const parts = [actionWord(a.action)];
        const st = describeSourceType(a.digitalSourceType); if (st) parts.push(st.toLowerCase());
        if (a.softwareAgent) parts.push(`with ${a.softwareAgent}`);
        return parts.join(", ");
      });
      const ai = v.actions.find(a => /trainedAlgorithmicMedia|compositeSynthetic/i.test(a.digitalSourceType || ""));
      cards.push({ ...evidence({ kind: KIND.SIGNED, status: v.failures?.length ? STATUS.INVALID : STATUS.FOUND,
        statusText: v.failures?.length ? "Unverified claims" : (ai ? "AI use recorded" : "Recorded"),
        title: ai ? "The creator recorded generative AI use" : "Recorded creation and editing steps",
        detail: lines.join(" · ") + (v.actions.length > 8 ? ` · and ${v.actions.length - 8} more` : "") + (v.ingredientCount ? `. ${v.ingredientCount} ingredient file(s) referenced.` : "."),
        ...meta, scope: ai ? "This image file, as declared by its creator" : "This image file" }) });
    } else {
      cards.push(evidence({ kind: KIND.UNKNOWN, status: STATUS.MISSING, statusText: STATUS_LABEL.NOTHING_FOUND, title: "No creation or editing actions recorded",
        detail: "The manifest carries no c2pa.actions assertion, so it does not say how the image was made.", ...meta }));
    }
    return cards;
  }

  // Reverse image search is an opt-in hand-off: only offered when nothing is embedded and the image
  // has a public http(s) address. Clicking sends that address, and nothing else, to the third party.
  function reverseSearchActions(url) {
    const enc = encodeURIComponent(url);
    return [
      { label: "Search with Google Lens", onClick: () => openTab(`https://lens.google.com/uploadbyurl?url=${enc}`) },
      { label: "Search with TinEye", onClick: () => openTab(`https://tineye.com/search?url=${enc}`) },
    ];
  }

  // Shared by the Image tab (dropped file) and the right-click handler (file fetched inside the page).
  // Every state is reported distinctly: nothing embedded, container present but verifier missing or
  // failing, container unreadable, signature invalid, signature valid, signer trusted.
  async function verifyBytes(bytes, source) {
    const handoff = { label: "Open Content Credentials Verify", onClick: () => openTab(VERIFY_URL) };
    const result = detectC2PA(bytes);
    const cards = [];
    const scope = "This image file";
    const url = safeHttpUrl(source.url) || null;
    if (result.format === "unknown") {
      cards.push(evidence({ kind: KIND.UNKNOWN, status: STATUS.UNAVAILABLE, statusText: STATUS_LABEL.COULD_NOT_CHECK, title: "Unrecognised image format",
        detail: `${source.name} is not a JPEG, PNG, WebP, GIF, HEIC or AVIF file, so Content Credentials could not be checked.`,
        sourceLabel: source.label, sourceUrl: url }));
    } else if (!result.present) {
      cards.push({ ...evidence({ kind: KIND.UNKNOWN, status: STATUS.MISSING, statusText: STATUS_LABEL.NOTHING_FOUND, title: "No Content Credentials embedded",
        detail: `The ${result.format.toUpperCase()} container holds no C2PA manifest. Credentials may have been stripped by a platform, or never attached. This says nothing about whether the image was AI-generated.`
          + (url ? " Reverse image search can show where else this image appears. Opens a third-party site with this image's address; nothing else is sent." : ""),
        sourceLabel: source.label, sourceUrl: url, scope }), actions: url ? reverseSearchActions(url) : [] });
    } else {
      const verified = self.C2PAVerifier ? await self.C2PAVerifier.verify(bytes, source.mime || "") : null;
      if (verified && verified.found) {
        cards.push(...cardsForVerifiedImage(verified, { ...source, url }));
      } else if (verified && verified.found === false) {
        cards.push(evidence({ kind: KIND.UNKNOWN, status: STATUS.INVALID, statusText: STATUS_LABEL.INVALID, title: "Content Credentials container is unreadable",
          detail: `A C2PA segment was found (${result.how}) but the verifier could not parse a manifest from it, so the credentials are malformed or truncated.`,
          sourceLabel: source.label, sourceUrl: url, scope }));
      } else {
        cards.push(evidence({ kind: KIND.SIGNED, status: STATUS.UNAVAILABLE, statusText: STATUS_LABEL.CREDENTIALS_PRESENT, title: "Content Credentials are embedded",
          detail: `A C2PA manifest store was found (${result.how}). ${verified?.error ? `Local verification failed (${verified.error}).` : "The local verifier is not built into this copy of the extension (run npm run build:c2pa)."} Validate the signature with Content Credentials Verify before relying on its claims.`,
          sourceLabel: source.label, sourceUrl: url, scope }));
      }
    }
    cards.push({ ...evidence({ kind: KIND.SIGNED, status: STATUS.UNAVAILABLE, statusText: "Hand-off", title: "Second opinion: Content Credentials Verify",
      detail: "This extension does not upload your file. To cross-check the signature and see thumbnails of each ingredient, drop the same file on the Verify site yourself.",
      sourceUrl: VERIFY_URL, sourceLabel: "verify.contentauthenticity.org" }), actions: [handoff] });
    return cards;
  }

  async function checkImage(file) {
    const list = $("#results-image");
    if (!file) return;
    list.setAttribute("aria-busy", "true");
    renderCards(list, [evidence({ kind: KIND.SIGNED, status: "loading", title: `Reading ${file.name}…` })]);
    try {
      if (file.size > MAX_IMAGE_BYTES) throw new Error(`File is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      renderCards(list, [evidence({ kind: KIND.SIGNED, status: "loading", title: "Checking for Content Credentials on this device…" })]);
      renderCards(list, await verifyBytes(bytes, { label: `${file.name} (local file)`, name: file.name, mime: file.type, url: null }));
    } catch (err) {
      renderCards(list, [evidence({ kind: KIND.UNKNOWN, status: STATUS.UNAVAILABLE, statusText: STATUS_LABEL.COULD_NOT_CHECK, title: "The image could not be read",
        detail: `${err?.message || "Unknown error"}. Choose the file again.` })]);
    } finally {
      list.setAttribute("aria-busy", "false");
    }
  }

  // ---- Tabs ----------------------------------------------------------------------
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  function selectTab(name, focus) {
    for (const tab of tabs) {
      const on = tab.dataset.panel === name;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      document.getElementById(`panel-${tab.dataset.panel}`).hidden = !on;
      if (on && focus) tab.focus();
    }
    try { localStorage.setItem("act.tab", name); } catch { /* storage may be unavailable */ }
  }
  for (const tab of tabs) {
    tab.addEventListener("click", () => selectTab(tab.dataset.panel));
    tab.addEventListener("keydown", e => {
      const i = tabs.indexOf(tab);
      const next = e.key === "ArrowRight" ? tabs[(i + 1) % tabs.length] : e.key === "ArrowLeft" ? tabs[(i - 1 + tabs.length) % tabs.length]
        : e.key === "Home" ? tabs[0] : e.key === "End" ? tabs[tabs.length - 1] : null;
      if (next) { e.preventDefault(); selectTab(next.dataset.panel, true); }
    });
  }

  // ---- How to use ----------------------------------------------------------------
  function showHelp(open, anchor) {
    const panel = $("#howto"), toggle = $("#help-toggle");
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (open && anchor) $(anchor)?.scrollIntoView({ block: "start" });
    if (!open) { try { localStorage.setItem("act.seenHowTo", "1"); } catch { /* ignore */ } }
  }
  $("#help-toggle").addEventListener("click", () => showHelp($("#howto").hidden));
  $("#help-footer").addEventListener("click", () => showHelp(true));
  $("#help-dismiss").addEventListener("click", () => { showHelp(false); $("#check-page").focus(); });

  // ---- Right-click hand-off ---------------------------------------------------------
  // background.js stores one pendingRequest per click. Consume it on open; run its handler if the
  // request is for this tab and fresh, otherwise behave as a normal popup open.
  const ui = {
    renderCards: cards => renderCards($("#results-page"), cards),
    cardsForArticle, openTab, VERIFY_URL, evidence, KIND, STATUS, verifyBytes,
  };
  async function takePendingRequest() {
    try {
      const { pendingRequest } = await chrome.storage.session.get("pendingRequest");
      if (!pendingRequest) return null;
      await chrome.storage.session.remove("pendingRequest");
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !isPendingActionable(pendingRequest, tab.id, Date.now())) return null;
      const handler = self.IsItAI?.handlers?.[pendingRequest.kind];
      return handler ? { request: pendingRequest, tab, handler } : null;
    } catch { return null; }
  }
  async function runPending({ request, tab, handler }) {
    selectTab("page");
    autoRan = true;
    const button = $("#check-page"), list = $("#results-page");
    $("#summary-page").hidden = true;
    setBusy(button, list, true);
    renderCards(list, [evidence({ kind: KIND.UNKNOWN, status: "loading", title: "Reading the current tab…" })]);
    try {
      const cards = await handler(request, tab, ui);
      if (Array.isArray(cards)) { renderCards(list, cards); showSummary(cards, { title: tab.title || "", url: tab.url }); setBadge(tab.id, cards); }
    } catch (err) {
      renderCards(list, [evidence({ kind: KIND.UNKNOWN, status: STATUS.UNAVAILABLE, title: "This page could not be checked",
        detail: explainPageError(err?.message, tab?.url) })]);
    } finally {
      setBusy(button, list, false);
      button.textContent = "Check again";
    }
  }
  async function startup() {
    const pending = await takePendingRequest();
    if (pending) await runPending(pending); else autoRunIfPossible();
  }

  // ---- Wiring --------------------------------------------------------------------
  $("#check-page").addEventListener("click", checkPage);
  $("#copy-page").addEventListener("click", copySummary);
  $("#check-link").addEventListener("click", checkLink);
  $("#link-input").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); checkLink(); } });
  $("#image-input").addEventListener("change", e => checkImage(e.target.files?.[0]));
  const zone = $("#dropzone");
  for (const type of ["dragenter", "dragover"]) zone.addEventListener(type, e => { e.preventDefault(); zone.classList.add("is-over"); });
  for (const type of ["dragleave", "drop"]) zone.addEventListener(type, e => { e.preventDefault(); zone.classList.remove("is-over"); });
  zone.addEventListener("drop", e => checkImage(e.dataTransfer?.files?.[0]));

  let initial = "page", seenHowTo = false;
  try { initial = localStorage.getItem("act.tab") || "page"; seenHowTo = localStorage.getItem("act.seenHowTo") === "1"; } catch { /* ignore */ }
  selectTab(tabs.some(t => t.dataset.panel === initial) ? initial : "page");
  if (!seenHowTo) showHelp(true);
  describeTarget();
  startup();
  for (const tab of tabs) tab.addEventListener("click", () => { if (tab.dataset.panel === "page") autoRunIfPossible(); });
})();
