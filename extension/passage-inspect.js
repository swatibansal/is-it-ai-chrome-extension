// Page side of the passage workflow. Injected with chrome.scripting.executeScript({ func }) after
// lib.js and inspect.js ran in the same isolated world, so self.ContentEvidence is available.
// Reads the DOM only and returns plain data: the passage, the article's dates and any disclosure
// notes outside the running text (footers, asides, footnotes, editor's notes).
self.IsItAI = self.IsItAI || {};
self.IsItAI.inspectPassage = function inspectPassage(selectionText) {
  const CE = self.ContentEvidence;
  const text = el => (el?.innerText || el?.textContent || "").trim();
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
  const lines = s => s.split(/\r?\n+/).map(l => l.trim()).filter(Boolean);
  const article = document.querySelector("article") || document.querySelector('[itemtype*="schema.org/Article" i], [itemtype*="schema.org/BlogPosting" i], [itemtype*="schema.org/NewsArticle" i]');
  const scope = article || document.querySelector("main") || document.body;

  // Passage: the live selection if still present, else the text handed over by the menu click.
  const sel = getSelection();
  const live = sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, " ").trim() : "";
  const passage = clip(live || String(selectionText || ""), 600);
  let containerTag = null;
  if (live && sel.anchorNode) {
    const start = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
    const block = start?.closest?.("p, li, blockquote, figcaption, h1, h2, h3, h4, h5, h6, td");
    containerTag = block ? block.tagName.toLowerCase() : null;
  }

  // Dates: JSON-LD, then article meta tags, then the first <time datetime> in the article.
  let dates = { published: null, modified: null, via: null };
  const flatten = node => (Array.isArray(node) ? node.flatMap(flatten) : node && typeof node === "object" ? [node, ...flatten(node["@graph"] || [])] : []);
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      for (const node of flatten(JSON.parse(s.textContent))) {
        if (node.datePublished || node.dateModified) { dates = { published: node.datePublished || null, modified: node.dateModified || null, via: "JSON-LD" }; break; }
      }
    } catch { /* ignore malformed JSON-LD */ }
    if (dates.via) break;
  }
  if (!dates.via) {
    const pub = document.querySelector('meta[property="article:published_time"]')?.content;
    const mod = document.querySelector('meta[property="article:modified_time"]')?.content;
    if (pub || mod) dates = { published: pub || null, modified: mod || null, via: "article meta tags" };
  }
  if (!dates.via) {
    const t = scope.querySelector("time[datetime]");
    if (t) dates = { published: t.getAttribute("datetime"), modified: null, via: "time element" };
  }

  // Notes: disclosures in end matter (footers, asides, footnotes, editor's notes) and in labelled
  // disclosure blocks. End matter is not part of the running text, so its lines are removed before
  // the article text is checked again for a disclosure of its own.
  const END_SEL = 'footer, aside, .footnotes, [role="doc-endnotes"], [role="doc-footnote"], [class*="editor" i][class*="note" i]';
  const NOTE_SEL = `${END_SEL}, [class*="disclosure" i], [class*="disclaimer" i], [class*="correction" i]`;
  const cls = el => el.getAttribute("class") || "";
  const notes = [], seen = new Set();
  for (const el of scope.querySelectorAll(NOTE_SEL)) {
    const line = CE.findDisclosure(text(el));
    if (!line || seen.has(line)) continue;
    // Let the innermost container name the location (an editor's note inside a footer).
    if ([...el.querySelectorAll(NOTE_SEL)].some(inner => CE.findDisclosure(text(inner)) === line)) continue;
    seen.add(line);
    const roleAndClass = `${cls(el)} ${el.getAttribute("role") || ""}`;
    const where = el.tagName === "FOOTER" ? "a footer at the end of the article"
      : el.tagName === "ASIDE" ? "an aside"
      : /note/i.test(cls(el)) ? "an editor's note"
      : /footnote|endnote/i.test(roleAndClass) ? "the footnotes"
      : "a disclosure block";
    const endMatter = !!el.closest(END_SEL);
    notes.push({ line: clip(line, 300), where, endMatter, anchor: { type: "text", text: line } });
    if (notes.length >= 4) break;
  }
  const endMatterLines = new Set();
  for (const el of scope.querySelectorAll(END_SEL)) for (const l of lines(text(el))) endMatterLines.add(l);
  const bodyLines = lines(text(scope)).filter(l => !endMatterLines.has(l));
  const bodyDisclosure = CE.findDisclosure(bodyLines.join("\n"));

  return {
    passage, containerTag, dates, notes,
    bodyDisclosure: bodyDisclosure ? clip(bodyDisclosure, 300) : null,
    textLength: text(scope).length,
  };
};
