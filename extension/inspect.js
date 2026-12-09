// Injected into the active tab (after lib.js) by chrome.scripting.executeScript.
// Runs in an isolated world, reads the DOM only, and returns a plain object.
// The value of this last expression is what executeScript hands back to the popup.
(() => {
  "use strict";
  const { findDisclosure, parseYouTubeUrl, youTubeEntryType, detectPlatform, platformById } = self.ContentEvidence;
  const text = el => (el?.innerText || el?.textContent || "").trim();
  const clip = (s, n = 200) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

  // ---- YouTube -----------------------------------------------------------------
  // YouTube renders uploader disclosures in a "How this was made" section of the structured
  // description. On watch pages it sits inside the collapsed description; on Shorts it sits in the
  // hidden description panel. Both are in the DOM before the user expands anything, so we read
  // textContent rather than innerText.
  const video = parseYouTubeUrl(location.href);
  if (video || /(^|\.)youtube\.com$/.test(location.hostname)) {
    const isShorts = /^\/shorts\//.test(location.pathname);
    const LABEL = /^(?:made with ai|altered or synthetic content|significant ai use|ai-generated content|synthetic content|auto-dubbed|auto-generated|automatically generated)$/i;
    const HEADING = /^how this (?:content )?was made$/i;
    // Text nodes in document order, skipping link text ("Learn more" in any language).
    const leafTexts = root => {
      const out = [], walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.parentElement?.closest("a")) continue;
        const t = n.textContent.trim().replace(/\s+/g, " ");
        if (t) out.push(t);
      }
      return out;
    };

    const entries = [];
    const sections = [...document.querySelectorAll("how-this-was-made-section-view-model")];
    for (const sec of sections) {
      const links = [...sec.querySelectorAll("a[href]")].map(a => a.href).filter(h => /^https?:/i.test(h));
      // The first text node is the section heading ("How this was made") in every locale.
      const items = leafTexts(sec).slice(1).filter(t => !HEADING.test(t));
      // Walk the section: the first line is the label, then one line of description.
      let i = 0;
      while (i < items.length) {
        const label = items[i];
        const description = items[i + 1] && !LABEL.test(items[i + 1]) && items[i + 1].length > label.length ? items[i + 1] : "";
        const helpUrl = links.length ? links[Math.min(entries.length, links.length - 1)] : null;
        const type = youTubeEntryType(helpUrl, label, description);
        entries.push({ label, description, helpUrl, type, anchor: { type: "text", text: label } });
        i += description ? 2 : 1;
      }
    }
    // YouTube often renders the section twice (collapsed and expanded copies); keep one of each entry.
    const seen = new Set();
    const uniqueEntries = entries.filter(e => { const k = `${e.label}|${e.description}`.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });

    // Legacy fallback: a visible marker line in the rendered video details.
    let legacyMarker = null;
    if (!sections.length) {
      const MARKER = /^(?:how this (?:content )?was made|made with ai|altered or synthetic content|significant ai use)\b/i;
      for (const el of document.querySelectorAll("ytd-watch-metadata, ytm-watch-metadata, ytd-reel-player-overlay-renderer, ytm-slim-video-metadata-section-renderer")) {
        const hit = (el.innerText || "").split("\n").map(l => l.trim()).find(l => l.length <= 160 && MARKER.test(l) && !HEADING.test(l));
        if (hit) { legacyMarker = hit; break; }
      }
    }

    const descriptionLoaded = !!document.querySelector(
      "ytd-structured-description-content-renderer, #description-inline-expander, ytd-watch-metadata #description, ytm-watch-metadata, ytd-engagement-panel-section-list-renderer[target-id='engagement-panel-structured-description']"
    );
    return {
      type: "youtube",
      pageUrl: location.href,
      videoId: video?.id || null,
      videoKind: video?.kind || (isShorts ? "shorts" : "watch"),
      canonicalUrl: video?.canonicalUrl || location.href,
      title: clip(text(document.querySelector("h1, yt-shorts-video-title-view-model")) || document.title, 120),
      sectionFound: sections.length > 0,
      entries: uniqueEntries,
      legacyMarker,
      legacyMarkerAnchor: legacyMarker ? { type: "text", text: legacyMarker } : null,
      descriptionLoaded,
    };
  }

  // ---- Social and video platforms ----------------------------------------------------
  // Labels such as Instagram's "AI info" or TikTok's "AI-generated" only exist in the logged-in DOM.
  // We search visible text nodes and common attributes for the platform's wording, scoped to the
  // post container when one can be found, and quote the explanation sheet if it is open.
  const platform = detectPlatform(location.href);
  if (platform) {
    const def = platformById(platform.id);
    const NAV = /^\/(?:explore|reels?|direct|accounts|stories|about|legal|privacy|terms|help|developers|press|api|jobs|locations|login|signup|home|search|following|foryou|live|upload|messages|notifications|settings|i|home|compose|tag|discover|business|feed|mynetwork|jobs|watch|marketplace|groups|gaming|bookmarks|friends|events|memories|saved|pages|recent)(?:\/|$)/i;
    const container = document.querySelector("article, main [role='dialog'], main, [role='main']") || document.body;

    // Attribution: handle from the URL, else the first profile-shaped link in the post header.
    let handle = platform.handle, profileUrl = handle ? `${location.origin}/${platform.id === "tiktok" || platform.id === "threads" ? "@" : ""}${handle}` : null, displayName = null, via = handle ? "the post URL" : null;
    if (!handle) {
      const header = container.querySelector("header") || container;
      for (const a of header.querySelectorAll("a[href]")) {
        const path = (() => { try { return new URL(a.href).pathname; } catch { return ""; } })();
        if (/^\/[A-Za-z0-9_.-]+\/?$/.test(path) && !NAV.test(path) && text(a)) { handle = path.replace(/\//g, ""); profileUrl = a.href; displayName = clip(text(a), 80); via = "the profile link on the post"; break; }
        if (/^\/@[A-Za-z0-9_.-]+\/?$/.test(path) && text(a)) { handle = path.replace(/\/|@/g, ""); profileUrl = a.href; displayName = clip(text(a), 80); via = "the profile link on the post"; break; }
      }
    }
    if (!displayName) {
      const og = document.querySelector('meta[property="og:title"]')?.content || "";
      const m = /^(.+?) (?:on|\(@)/.exec(og); if (m) displayName = clip(m[1], 80);
    }

    // Labels: exact chip text in visible elements, plus explanation-sheet sentences, plus attributes.
    const labels = [];
    if (def.chip) {
      const seen = new Set();
      const push = (quote, via, scope) => { const k = quote.toLowerCase(); if (!seen.has(k) && labels.length < 6) { seen.add(k); labels.push({ quote: clip(quote, 240), via, scope, anchor: { type: "text", text: quote } }); } };
      const roots = [container, document.body];
      for (const root of roots) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const t = n.textContent.trim().replace(/\s+/g, " ");
          if (!t || t.length > 400) continue;
          const el = n.parentElement; if (!el || !el.offsetParent && el.tagName !== "BODY") continue;
          if (def.chip.test(t)) push(t, "label shown on the post", root === container ? "post" : "page");
          else if (def.sheet && def.sheet.test(t) && t.length <= 300 && t.split(" ").length >= 3) push(t, "platform explanation text", root === container ? "post" : "page");
        }
        if (labels.length) break;
      }
      if (!labels.length) {
        for (const el of container.querySelectorAll("[aria-label], [title], img[alt], svg[aria-label]")) {
          const v = el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt") || "";
          if (def.chip.test(v.trim()) || (def.sheet && def.sheet.test(v) && v.length <= 300)) push(v.trim(), "accessibility label on the post", "post");
        }
      }
    }

    // Caption disclosure written by the creator (e.g. "#ai" alone does not count; needs an explicit statement).
    const caption = text(container.querySelector("h1, [data-e2e='browse-video-desc'], [data-e2e='video-desc'], ._a9zs, [dir='auto'] h1") || container).slice(0, 4000);
    const captionDisclosure = findDisclosure(caption);
    const loginWall = /log in|sign up|create new account/i.test(text(document.body).slice(0, 1500)) && text(document.body).length < 3500;

    return {
      type: "platform",
      platform: platform.id, platformName: platform.name, noun: platform.noun, isPost: platform.isPost,
      pageUrl: location.href, canonicalUrl: platform.canonicalUrl,
      title: clip(document.title, 120),
      account: handle ? { handle, displayName, profileUrl, via } : null,
      labels, hasLabels: platform.hasLabels, where: platform.where, note: platform.note,
      captionDisclosure: captionDisclosure ? clip(captionDisclosure, 300) : null,
      captionDisclosureAnchor: captionDisclosure ? { type: "text", text: captionDisclosure } : null,
      loginWall,
      textLength: text(container).length,
    };
  }

  // ---- Articles and blogs --------------------------------------------------------
  const article = document.querySelector("article") || document.querySelector('[itemtype*="schema.org/Article" i], [itemtype*="schema.org/BlogPosting" i], [itemtype*="schema.org/NewsArticle" i]');
  const main = document.querySelector("main");
  const scope = article || main || document.body;
  const scopeName = article ? "article" : main ? "main content" : "page";

  // Structured metadata: prefer an Article-like JSON-LD object's author.
  function jsonLdAuthor() {
    const ARTICLE = /^(?:Article|NewsArticle|BlogPosting|TechArticle|Report|ScholarlyArticle|CreativeWork)$/i;
    const flatten = node => (Array.isArray(node) ? node.flatMap(flatten) : node && typeof node === "object" ? [node, ...flatten(node["@graph"] || [])] : []);
    const pick = a => {
      const first = Array.isArray(a) ? a[0] : a;
      if (!first) return null;
      if (typeof first === "string") return { name: first, url: null };
      return { name: first.name || null, url: first.url || first["@id"] || first.sameAs?.[0] || null };
    };
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        for (const node of flatten(JSON.parse(s.textContent))) {
          const type = [].concat(node["@type"] || []).find(t => ARTICLE.test(String(t)));
          if (type && node.author) {
            const a = pick(node.author);
            if (a?.name) return { ...a, via: `JSON-LD ${type}` };
          }
        }
      } catch { /* ignore malformed JSON-LD */ }
    }
    return null;
  }

  let author = null;
  const relAuthor = scope.querySelector('a[rel~="author"]') || (article ? null : document.querySelector('a[rel~="author"]'));
  // Some sites (CNET) put "See full bio" in the rel=author link; that is a label, not a name.
  const GENERIC_LINK = /^(?:see (?:full )?bio|full bio|view (?:full )?(?:profile|bio)|profile|author|bio|read more|more)$/i;
  if (relAuthor && text(relAuthor) && !GENERIC_LINK.test(text(relAuthor))) author = { name: clip(text(relAuthor), 120), url: relAuthor.href, via: "rel=author link" };
  if (!author) { const a = jsonLdAuthor(); if (a) author = { ...a, name: clip(a.name, 120) }; }
  if (!author) {
    const el = scope.querySelector('[itemprop="author"] [itemprop="name"], [itemprop="author"], [rel="author"], .byline, .author, [class*="byline" i], [class*="author-name" i]');
    // Byline blocks often bundle a timestamp or role on following lines; keep the first line only.
    const firstLine = el ? text(el).split("\n").map(l => l.trim()).find(Boolean) || "" : "";
    if (firstLine) author = { name: clip(firstLine.replace(/^by\s+/i, ""), 120), url: el.closest("a")?.href || el.querySelector("a")?.href || null, via: `${scopeName} byline markup` };
  }
  if (!author) {
    const meta = document.querySelector('meta[name="author"], meta[property="article:author"]')?.content?.trim();
    if (meta) author = { name: clip(meta, 120), url: /^https?:/i.test(meta) ? meta : null, via: "page <meta> author" };
  }

  // Generic bylines attribute the text to an organisation or role, not a person.
  const GENERIC = /^(?:by\s+)?(?:staff|team|editors?|editorial (?:team|staff|board)|newsroom|admin(?:istrator)?|contributors?|guest (?:author|writer|post)|anonymous|.*\b(?:staff|team|desk)\b)$/i;
  if (author && GENERIC.test(author.name)) author.weak = "a generic byline that names a role or organisation rather than a person";
  // Anchors let the popup point back at the finding on the page. Plain data only; no element references.
  if (author) author.anchor = { type: "text", text: author.name };

  // Some publishers mark AI-assisted articles with a small badge beside the byline (e.g. an "AI" chip).
  let aiBadge = null;
  const bylineArea = (relAuthor || scope.querySelector('.byline, .author, [class*="byline" i], [itemprop="author"]'))?.closest("header, .byline, .author, [class*=\"byline\" i], [class*=\"meta\" i], p, div") || scope.querySelector("header");
  if (bylineArea) {
    const BADGE_ATTR = /\bAI\b.{0,40}\b(?:assist|generat|writt|help|produc)|\b(?:assist|generat|writt|help|produc).{0,40}\bAI\b/i;
    for (const el of bylineArea.querySelectorAll("*")) {
      const attr = [el.getAttribute("title"), el.getAttribute("alt"), el.getAttribute("aria-label"), el.dataset?.tooltip].filter(Boolean).join(" ");
      const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join(" ");
      if (BADGE_ATTR.test(attr)) { aiBadge = { text: clip(attr, 200), via: "badge tooltip next to the byline" }; break; }
      if (/^AI(?:-assisted|-generated)?$/i.test(own) && el.children.length === 0 && el !== relAuthor) { aiBadge = { text: own, via: "badge next to the byline" }; break; }
    }
  }

  if (aiBadge) aiBadge.anchor = { type: "text", text: aiBadge.text };

  const bodyText = text(scope);
  const disclosure = findDisclosure(bodyText);
  const canonical = document.querySelector('link[rel="canonical"]')?.href || location.href;

  // Article images worth checking for Content Credentials (fetched later, on request).
  const imageCandidates = [...new Set([...scope.querySelectorAll("img")]
    .filter(img => Math.max(img.naturalWidth || 0, Number(img.getAttribute("width")) || 0, img.getBoundingClientRect().width || 0) >= 150
      && /^https?:/i.test(img.currentSrc || img.src))
    .map(img => img.currentSrc || img.src))].slice(0, 6);

  return {
    type: "article",
    pageUrl: location.href,
    canonicalUrl: canonical,
    title: clip(text(scope.querySelector("h1")) || document.title, 120),
    scopeName,
    author,
    aiBadge,
    disclosure: disclosure ? clip(disclosure, 300) : null,
    disclosureAnchor: disclosure ? { type: "text", text: disclosure } : null,
    textLength: bodyText.length,
    imageCandidates,
  };
})();
