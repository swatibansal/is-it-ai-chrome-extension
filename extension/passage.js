// Popup side of the passage workflow. Registered as the "passage" pending handler, which popup.js
// runs when the user chose "Check this passage with IsItAI" from the right-click menu.
// The passage itself is never classified: its card stays "Nothing found" unless a disclosure on the
// page says, in its own words, that it covers the article's text.
(() => {
  "use strict";
  const { disclosureScope, scopeText, scopeCoversText, normaliseDate, describeDates, safeHttpUrl, STATUS_LABEL } = self.ContentEvidence;

  const lowerFirst = s => s.charAt(0).toLowerCase() + s.slice(1);

  function passageCards(article, extra, ui) {
    const { evidence, KIND, STATUS } = ui;
    const pageUrl = safeHttpUrl(article.canonicalUrl) || safeHttpUrl(article.pageUrl);

    // The article check reads the whole <article>, end matter included. Here the body is re-read
    // with footers, asides and notes excluded, so a footnote is reported where it was found rather
    // than as a disclosure "in the article text".
    const bodyDisclosure = extra.bodyDisclosure || null;
    const articleCards = ui.cardsForArticle({ ...article, disclosure: bodyDisclosure });
    const bodyScope = bodyDisclosure ? disclosureScope(bodyDisclosure) : null;
    for (const c of articleCards) if (c.title.startsWith("Explicit AI-use disclosure in")) c.scope = scopeText(bodyScope);

    const noteScopes = (extra.notes || [])
      .filter(n => n.line && n.line !== bodyDisclosure)
      .map(n => ({ ...n, scope: disclosureScope(n.line) }));
    const covering = (bodyScope && scopeCoversText(bodyScope) && { line: bodyDisclosure, scope: bodyScope })
      || noteScopes.find(n => scopeCoversText(n.scope)) || null;
    const narrow = (!covering && (bodyScope ? { scope: bodyScope } : noteScopes[0])) || null;

    const passageText = String(extra.passage || "");
    const anchor = passageText ? { type: "text", text: passageText.slice(0, 80) } : undefined;
    const passage = covering
      ? { ...evidence({ kind: KIND.PLATFORM, status: STATUS.FOUND, statusText: STATUS_LABEL.DISCLOSURE_FOUND,
          title: "The article's disclosure covers this passage",
          detail: `The page states: “${covering.line}” It applies to the article's text, not to any one sentence specifically.`,
          sourceUrl: pageUrl, sourceLabel: "This page", scope: "The selected passage, as part of this article's text" }),
          quote: passageText, anchor }
      : { ...evidence({ kind: KIND.UNKNOWN, status: STATUS.MISSING, statusText: STATUS_LABEL.NOTHING_FOUND, title: "Selected passage",
          detail: "No evidence specific to this passage. A page-level byline or disclosure applies to the article, not to any one sentence."
            + (narrow ? ` The disclosure on this page covers ${lowerFirst(scopeText(narrow.scope))}, not the text.` : ""),
          sourceUrl: pageUrl, sourceLabel: "This page", scope: "The selected passage" }),
          quote: passageText, anchor };

    const via = extra.dates?.via || null;
    const published = normaliseDate(extra.dates?.published), modified = normaliseDate(extra.dates?.modified);
    const when = describeDates({ published, modified });
    const dates = when && via
      ? evidence({ kind: KIND.ATTRIBUTION, status: STATUS.FOUND, statusText: "Dates found", title: when,
          detail: `From the page's ${via}. Dates say when the publisher released or changed the piece, not how it was written.`,
          sourceUrl: pageUrl, sourceLabel: `This page (${via})`, scope: `This ${article.scopeName}` })
      : evidence({ kind: KIND.ATTRIBUTION, status: STATUS.MISSING, statusText: "Dates not found", title: "No publication date found",
          detail: "No JSON-LD, article meta tag or time element gives a publication date.",
          sourceUrl: pageUrl, sourceLabel: "This page", scope: `This ${article.scopeName}` });

    const noteCards = noteScopes.map(n => ({ ...evidence({ kind: KIND.PLATFORM, status: STATUS.FOUND, statusText: STATUS_LABEL.DISCLOSURE_FOUND,
      title: `Explicit AI-use disclosure in ${n.where}`, sourceUrl: pageUrl, sourceLabel: "This page", scope: scopeText(n.scope) }),
      quote: n.line, anchor: n.anchor }));

    // cardsForArticle returns [attribution, (AI badge), body disclosure or unreadable]; the dates
    // card slots in after the attribution and the notes follow the body result.
    const [attribution, ...rest] = articleCards;
    return [passage, attribution, dates, ...rest, ...noteCards];
  }

  self.IsItAI.registerPending("passage", async (request, tab, ui) => {
    const target = { tabId: tab.id, frameIds: [request.frameId || 0] };
    const [{ result: article }] = await chrome.scripting.executeScript({ target, files: ["lib.js", "inspect.js"] });
    if (!article || typeof article !== "object") throw new Error("The page returned no result");
    if (article.type !== "article") {
      const what = article.type === "youtube" ? "a YouTube video" : article.type === "platform" ? `a ${article.platformName || "social"} ${article.noun || "post"}` : "something other than an article";
      return [ui.evidence({ kind: ui.KIND.UNKNOWN, status: ui.STATUS.UNAVAILABLE, statusText: STATUS_LABEL.COULD_NOT_CHECK,
        title: "Passage checks work on articles and blog posts",
        detail: `This page was read as ${what}. Use “Check this page” to see its labels instead.`,
        sourceUrl: safeHttpUrl(article.canonicalUrl) || safeHttpUrl(article.pageUrl), sourceLabel: "This page", scope: "The selected passage" })];
    }
    const [{ result: extra }] = await chrome.scripting.executeScript({ target, func: self.IsItAI.inspectPassage, args: [request.selectionText || ""] });
    if (!extra || typeof extra !== "object") throw new Error("The passage could not be read from the page");
    return passageCards(article, extra, ui);
  });
})();
