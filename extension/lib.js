// Pure helpers shared by the popup and the unit tests. No DOM, no chrome.* access.
// Loaded as a classic script in popup.html and via require() in Node tests.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ContentEvidence = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /** Evidence labels from the product rules. A byline is an attribution, not AI-use evidence. */
  const KIND = Object.freeze({
    SIGNED: "Signed provenance",
    PLATFORM: "Platform disclosure",
    DETECTOR: "Detector signal",
    UNKNOWN: "Unknown",
    ATTRIBUTION: "Attribution",
  });

  /** Status of a check: what we found, what was missing, what could not be checked. */
  const STATUS = Object.freeze({
    FOUND: "found",
    MISSING: "missing",
    INVALID: "invalid",
    UNAVAILABLE: "unavailable",
  });

  /** Human badge text per card. These describe the evidence found, never a judgement about the content. */
  const STATUS_LABEL = Object.freeze({
    BYLINE_FOUND: "Byline found",
    DISCLOSURE_FOUND: "Disclosure found",
    LABEL_FOUND: "Label found",
    CREDENTIALS_PRESENT: "Credentials present, unverified",
    SIGNATURE_VALID: "Signature valid",
    SIGNER_TRUSTED: "Signer trusted",
    INVALID: "Invalid",
    NOTHING_FOUND: "Nothing found",
    COULD_NOT_CHECK: "Could not check",
  });

  const MENU_PASSAGE = "isitai-passage", MENU_IMAGE = "isitai-image";
  const MAX_SELECTION = 2000;
  const PENDING_MAX_AGE_MS = 60_000;

  /**
   * Turns a chrome.contextMenus click into a plain request the popup can act on.
   * Returns null when nothing should happen. An image request with `error: "not-http"` means the
   * background should warn (badge "!") instead of storing the request.
   */
  function pendingRequestFromMenuClick(info, tab, now) {
    if (!info || !tab || typeof tab.id !== "number") return null;
    const base = { tabId: tab.id, frameId: info.frameId || 0, pageUrl: safeHttpUrl(info.pageUrl || tab.url) };
    if (info.menuItemId === MENU_PASSAGE) {
      const text = String(info.selectionText || "").replace(/\s+/g, " ").trim();
      if (!text) return null;
      return { kind: "passage", ...base, selectionText: text.slice(0, MAX_SELECTION), createdAt: now };
    }
    if (info.menuItemId === MENU_IMAGE) {
      const srcUrl = safeHttpUrl(info.srcUrl);
      return srcUrl ? { kind: "image", ...base, srcUrl, createdAt: now } : { kind: "image", ...base, srcUrl: null, error: "not-http", createdAt: now };
    }
    return null;
  }

  /** A stored request only applies to the tab it was made on and only for a minute. */
  function isPendingActionable(req, tabId, now) {
    if (!req || req.tabId !== tabId || typeof req.createdAt !== "number") return false;
    const age = now - req.createdAt;
    return age >= 0 && age < PENDING_MAX_AGE_MS;
  }

  const MAX_LINE = 300;

  // Explicit, labelled disclosures only. No sentence-level verdicts, no scores.
  const LABELLED = /^[\[(]?\s*(?:ai|a\.i\.|generative ai|ai[- ]use|ai[- ]usage|ai[- ]assistance|ai[- ]content|ai[- ]transparency)\s*(?:disclosure|statement|notice|note)\s*[:\-–—]\s*\S/i;
  const DISCLOSURE_LABEL = /^[\[(]?\s*(?:disclosure|editors?'?s?'? note|transparency note|note from the editors?)\s*[:\-–—]\s*.*\b(?:ai|artificial intelligence|machine[- ]generated|automation technology|automated|large language model|llm|chatgpt|gemini|claude|copilot|midjourney|dall[- ]?e|stable diffusion|sora|veo|runway|firefly)\b/i;
  const SELF_DESCRIBING = /\b(?:this (?:blog )?(?:article|post|story|text|piece|content|image|video|audio|transcript|summary)|portions? of this (?:article|post|story|content))\b[^.]{0,120}\b(?:(?:was|were|has been|have been|is|are)\s+(?:(?:partly|partially|wholly|entirely|collaboratively|jointly|largely|mostly)\s+|co-?)?(?:written|generated|created|produced|drafted|composed|translated|summari[sz]ed|edited|made|assisted)\s+(?:with|using|by)\b[^.]{0,60}\b(?:ai|artificial intelligence|automation technology|automated insights|automated (?:content|writing|news) (?:engine|system|platform)|a large language model|an? llm|chatgpt|gemini|claude|copilot|generative|natural language generation|sora|veo|midjourney|dall[- ]?e|stable diffusion|runway|kling|pika|firefly|suno|elevenlabs|heygen|synthesia)|ai[- ](?:generated|assisted|written|produced|created|translated))/i;
  // "Our writers and editors used an in-house natural language generation platform to assist with portions of this article" (Bankrate).
  const TOOL_FIRST = /\b(?:used|using)\s+an?\s+(?:in-house\s+|proprietary\s+|internal\s+)?(?:natural language generation|nlg|ai|generative ai|automation|automated content)\s+(?:platform|engine|tool|model|system)\b[^.]{0,40}\b(?:to (?:assist with|help (?:write|draft)|write|draft|generate|produce)|for)\s+(?:portions of\s+)?this (?:blog )?(?:article|post|story)\b/i;

  /** Returns the first explicit AI-use disclosure line in `text`, or null. */
  function findDisclosure(text) {
    if (typeof text !== "string" || !text) return null;
    const lines = text.split(/\r?\n+/).map(l => l.trim()).filter(l => l && l.length <= MAX_LINE);
    for (const line of lines) {
      if (LABELLED.test(line) || DISCLOSURE_LABEL.test(line)) return line;
    }
    for (const line of lines) {
      if (SELF_DESCRIBING.test(line) || TOOL_FIRST.test(line)) return line;
    }
    return null;
  }

  /** Accepts http(s) URLs only. Anything else (javascript:, data:, relative) is rejected. */
  function safeHttpUrl(value) {
    if (typeof value !== "string") return null;
    try {
      const u = new URL(value.trim());
      return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
    } catch {
      return null;
    }
  }

  const YT_ID = /^[A-Za-z0-9_-]{11}$/;

  /**
   * Parses a YouTube watch, Shorts, live, embed or youtu.be URL.
   * Returns { id, kind: "watch"|"shorts"|"live", canonicalUrl } or null.
   */
  function parseYouTubeUrl(value) {
    const href = safeHttpUrl(value);
    if (!href) return null;
    const u = new URL(href);
    const host = u.hostname.replace(/^www\.|^m\.|^music\./, "");
    let id = null, kind = "watch";
    if (host === "youtu.be") {
      id = u.pathname.split("/")[1] || null;
    } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      const parts = u.pathname.split("/").filter(Boolean);
      if (parts[0] === "watch") id = u.searchParams.get("v");
      else if (parts[0] === "shorts") { id = parts[1]; kind = "shorts"; }
      else if (parts[0] === "live") { id = parts[1]; kind = "live"; }
      else if (parts[0] === "embed" || parts[0] === "v") id = parts[1];
    } else {
      return null;
    }
    if (!id || !YT_ID.test(id)) return null;
    const canonicalUrl = kind === "shorts"
      ? `https://www.youtube.com/shorts/${id}`
      : `https://www.youtube.com/watch?v=${id}`;
    return { id, kind, canonicalUrl };
  }

  /** True when the trimmed input is exactly one http(s) URL. */
  function isSingleUrl(text) {
    const t = (text || "").trim();
    return !/\s/.test(t) && safeHttpUrl(t) !== null;
  }

  // YouTube's "Learn more" links identify "How this was made" entries in every language.
  const YT_HELP_TYPES = { "15447836": "ai", "15569972": "dubbed" };
  function youTubeEntryType(helpUrl, label, description) {
    const m = /support\.google\.com\/youtube\/answer\/(\d+)/i.exec(helpUrl || "");
    if (m) return YT_HELP_TYPES[m[1]] || "other";
    const t = `${label || ""} ${description || ""}`;
    if (/made with ai|altered or synthetic|significant ai|ai-generated|synthetic content/i.test(t)) return "ai";
    if (/auto-dubbed|automatically generated|auto-generated/i.test(t)) return "dubbed";
    return "other";
  }

  /**
   * Parses the HTML of a YouTube watch page (as fetched, not rendered) and extracts the
   * "How this was made" entries from the embedded ytInitialData JSON.
   * @returns {{ isWatchPage: boolean, title: string|null, entries: Array<{label,description,helpUrl,type}> }}
   */
  function parseYouTubeWatchHtml(html) {
    const out = { isWatchPage: false, title: null, entries: [] };
    if (typeof html !== "string") return out;
    out.isWatchPage = html.includes("ytInitialData") && /"videoDetails"|"videoPrimaryInfoRenderer"|"videoDescriptionHeaderRenderer"|ytd-watch/i.test(html);
    const t = /<title>([^<]*)<\/title>/i.exec(html);
    if (t) out.title = t[1].replace(/\s*-\s*YouTube\s*$/i, "").trim() || null;
    const KEY = '"howThisWasMadeSectionViewModel":';
    let i = html.indexOf(KEY);
    const seen = new Set();
    while (i >= 0) {
      const open = html.indexOf("{", i);
      let depth = 0, j = open, inStr = false, esc = false;
      for (; j < html.length; j++) {
        const c = html[j];
        if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
        if (c === '"') inStr = true;
        else if (c === "{") depth++;
        else if (c === "}") { depth--; if (!depth) break; }
      }
      let obj = null;
      try { obj = JSON.parse(html.slice(open, j + 1)); } catch { obj = null; }
      if (obj) {
        const items = Array.isArray(obj.items) ? obj.items : [obj];
        for (const item of items) {
          const label = item.bodyHeader?.content || item.header?.content || null;
          const body = item.bodyText?.content || item.body?.content || "";
          const urls = JSON.stringify(item).match(/\/\/support\.google\.com\/youtube\/answer\/\d+[^"\\]*/g) || [];
          const helpUrl = urls.length ? "https:" + urls[0] : null;
          // The "Learn more" link text is marked by a command run; cut it off by index, not by wording.
          const run = (item.bodyText?.commandRuns || []).find(r => Number.isInteger(r.startIndex));
          const description = (run && run.startIndex > 0 && run.startIndex + (run.length || 0) >= body.length - 1
            ? body.slice(0, run.startIndex) : body).trim();
          if (!label && !description) continue;
          const key = `${label}|${description}`.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          out.entries.push({ label: label || description, description: label ? description : "", helpUrl, type: youTubeEntryType(helpUrl, label, description) });
        }
      }
      i = html.indexOf(KEY, j > i ? j : i + KEY.length);
    }
    return out;
  }

  // ---- Social and video platforms ------------------------------------------------
  // Each entry: how to recognise the host and post URL, the account handle when it is in the URL,
  // the label wording the platform renders (chip) and the wording of its explanation sheet.
  // Wording is documented from public sources, not verified on every platform's live DOM; the
  // popup offers a "Copy page diagnostic" action so real markup can be fed back.
  const PLATFORMS = [
    { id: "instagram", name: "Instagram", host: /(^|\.)instagram\.com$/i,
      post: /^\/(?:reels?|p|tv)\/([A-Za-z0-9_-]+)/, handleFromPath: null,
      noun: path => (/^\/reels?\//.test(path) ? "reel" : "post"),
      chip: /^(?:AI info|Made with AI|Imagined with AI|AI Content|AI-generated)$/i,
      sheet: /(?:made or edited with AI|labeled this content as (?:made with|generated by) AI|detected (?:industry[- ]standard )?AI(?:-generated)? (?:signals|indicators|content)|generated (?:with|by) (?:Meta )?AI|Imagined with AI|AI info)/i,
      where: "beside the username, or under the ⋯ menu as “AI info”" },
    { id: "facebook", name: "Facebook", host: /(^|\.)facebook\.com$|(^|\.)fb\.watch$/i,
      post: /^\/(?:reel|watch|[^/]+\/(?:videos|posts|reels))\/?/, handleFromPath: null, noun: () => "post",
      chip: /^(?:AI info|Made with AI|Imagined with AI|AI Content)$/i,
      sheet: /(?:made or edited with AI|labeled this content as (?:made with|generated by) AI|detected (?:industry[- ]standard )?AI(?:-generated)? (?:signals|indicators|content)|Imagined with AI|AI info)/i,
      where: "beside the name on the post, or under the ⋯ menu as “AI info”" },
    { id: "threads", name: "Threads", host: /(^|\.)threads\.(?:net|com)$/i,
      post: /^\/@([A-Za-z0-9_.]+)\/post\/([A-Za-z0-9_-]+)/, handleFromPath: 1, noun: () => "post",
      chip: /^(?:AI info|Made with AI|Imagined with AI|AI Content)$/i,
      sheet: /(?:made or edited with AI|labeled this content as (?:made with|generated by) AI|detected (?:industry[- ]standard )?AI(?:-generated)? (?:signals|indicators|content)|AI info)/i,
      where: "beside the username as “AI info”" },
    { id: "tiktok", name: "TikTok", host: /(^|\.)tiktok\.com$/i,
      post: /^\/@([A-Za-z0-9_.]+)\/(?:video|photo)\/(\d+)/, handleFromPath: 1, noun: path => (/\/photo\//.test(path) ? "photo post" : "video"),
      chip: /^(?:Creator labeled as AI-generated|AI-generated|Labeled as AI-generated|AI-generated content)$/i,
      sheet: /(?:creator labeled (?:this (?:content|video) )?as AI-generated|labeled by TikTok as AI-generated|AI-generated content|made with (?:TikTok )?AI|Content Credentials)/i,
      where: "under the caption as “AI-generated” or “Creator labeled as AI-generated”" },
    { id: "pinterest", name: "Pinterest", host: /(^|\.)pinterest\.[a-z.]+$/i,
      post: /^\/pin\/(\d+)/, handleFromPath: null, noun: () => "Pin",
      chip: /^(?:AI modified|AI generated|AI-generated|Generated with AI)$/i,
      sheet: /(?:AI[- ]modified|AI[- ]generated|generated (?:with|by) AI|created with AI)/i,
      where: "in the Pin's corner as “AI modified”" },
    { id: "linkedin", name: "LinkedIn", host: /(^|\.)linkedin\.com$/i,
      // Pulse pages are long-form articles with a byline and Article JSON-LD: the article reader handles them.
      articles: /^\/pulse\//, post: /^\/(?:posts|feed\/update)\//, handleFromPath: null, noun: () => "post",
      chip: /^(?:Cr|Content Credentials|AI-generated)$/i,
      sheet: /(?:Content Credentials|generated (?:with|by) AI|AI[- ]generated|created with AI)/i,
      where: "as a “Cr” icon on the image or video when it carries Content Credentials" },
    { id: "x", name: "X", host: /(^|\.)(?:x|twitter)\.com$/i,
      post: /^\/([A-Za-z0-9_]+)\/status\/(\d+)/, handleFromPath: 1, noun: () => "post",
      chip: null, sheet: null, where: null,
      note: "X does not label AI-generated media and strips Content Credentials from uploads, so there is nothing to read here." },
    { id: "vimeo", name: "Vimeo", host: /(^|\.)vimeo\.com$/i,
      post: /^\/(\d+)/, handleFromPath: null, noun: () => "video",
      chip: null, sheet: null, where: null,
      note: "Vimeo has no AI-use label. Only a disclosure written into the description can be found." },
  ];

  /** Recognises a social/video platform from a URL. Returns null for everything else. */
  function detectPlatform(url) {
    const href = safeHttpUrl(url);
    if (!href) return null;
    const u = new URL(href);
    const platform = PLATFORMS.find(pf => pf.host.test(u.hostname));
    if (!platform) return null;
    if (platform.articles && platform.articles.test(u.pathname)) return null; // read as an article instead
    const m = platform.post.exec(u.pathname);
    const handle = m && platform.handleFromPath ? m[platform.handleFromPath] : null;
    return { id: platform.id, name: platform.name, isPost: !!m, noun: platform.noun(u.pathname), handle,
      canonicalUrl: u.origin + u.pathname, hasLabels: !!platform.chip, where: platform.where, note: platform.note || null };
  }
  function platformById(id) { return PLATFORMS.find(pf => pf.id === id) || null; }

  /** Pages Chrome never lets extensions read. */
  function isRestrictedUrl(url) {
    if (!url) return true;
    return /^(chrome|chrome-extension|chrome-untrusted|edge|about|devtools|view-source|file):/i.test(url)
      || /^https:\/\/chromewebstore\.google\.com\//i.test(url)
      || /^https:\/\/chrome\.google\.com\/webstore/i.test(url);
  }

  // ---- Content Credentials (C2PA) container detection -----------------------------
  // We only detect whether a C2PA manifest store is embedded. We do not validate
  // signatures locally, so the result is "present, not validated" or "missing".

  function ascii(bytes, start, len) {
    let s = "";
    for (let i = start; i < start + len && i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }
  function be32(b, i) { return ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]; }
  function le32(b, i) { return b[i] + (b[i + 1] << 8) + (b[i + 2] << 16) + ((b[i + 3] << 24) >>> 0); }

  function sniffFormat(b) {
    if (b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return "jpeg";
    if (b.length >= 8 && ascii(b, 1, 3) === "PNG" && b[0] === 0x89) return "png";
    if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
    if (b.length >= 12 && ascii(b, 4, 4) === "ftyp") return "bmff"; // HEIC/AVIF/MP4
    if (b.length >= 12 && ascii(b, 0, 4) === "GIF8") return "gif";
    return "unknown";
  }

  /**
   * Scans image bytes for an embedded C2PA manifest store.
   * @param {Uint8Array} bytes
   * @returns {{ format: string, present: boolean, how: string|null }}
   */
  function detectC2PA(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const format = sniffFormat(b);

    if (format === "jpeg") {
      // Walk marker segments. C2PA lives in APP11 (0xFFEB) JUMBF boxes labelled "c2pa".
      let i = 2;
      while (i + 4 <= b.length && b[i] === 0xFF) {
        const marker = b[i + 1];
        if (marker === 0xD8 || (marker >= 0xD0 && marker <= 0xD7) || marker === 0x01) { i += 2; continue; }
        if (marker === 0xDA || marker === 0xD9) break; // start of scan / end
        const len = (b[i + 2] << 8) + b[i + 3];
        if (len < 2) break;
        if (marker === 0xEB) {
          const seg = ascii(b, i + 4, Math.min(len - 2, 64));
          if (seg.startsWith("JP") && /c2pa|jumb/i.test(ascii(b, i + 4, Math.min(len - 2, 4096)))) {
            return { format, present: true, how: "JPEG APP11 JUMBF segment" };
          }
        }
        i += 2 + len;
      }
      return { format, present: false, how: null };
    }

    if (format === "png") {
      let i = 8;
      while (i + 8 <= b.length) {
        const len = be32(b, i);
        const type = ascii(b, i + 4, 4);
        if (type === "caBX") return { format, present: true, how: "PNG caBX chunk" };
        if (type === "IEND") break;
        i += 12 + len;
      }
      return { format, present: false, how: null };
    }

    if (format === "webp") {
      let i = 12;
      while (i + 8 <= b.length) {
        const type = ascii(b, i, 4);
        const len = le32(b, i + 4);
        if (type === "C2PA") return { format, present: true, how: "WebP C2PA chunk" };
        i += 8 + len + (len & 1);
      }
      return { format, present: false, how: null };
    }

    if (format === "bmff") {
      let i = 0;
      while (i + 8 <= b.length) {
        let size = be32(b, i);
        const type = ascii(b, i + 4, 4);
        if (type === "uuid" && size >= 24) {
          // C2PA uuid box: d8fec3d6-1b0e-483c-9297-5828877ec481
          const uuid = Array.from(b.slice(i + 8, i + 24)).map(x => x.toString(16).padStart(2, "0")).join("");
          if (uuid === "d8fec3d61b0e483c92975828877ec481") return { format, present: true, how: "BMFF C2PA uuid box" };
        }
        if (size === 1) size = Number((BigInt(be32(b, i + 8)) << 32n) | BigInt(be32(b, i + 12)));
        if (size === 0 || size < 8) break;
        i += size;
      }
      return { format, present: false, how: null };
    }

    return { format, present: false, how: null };
  }

  /** Human wording for IPTC / C2PA digitalSourceType URIs recorded in C2PA actions. */
  const SOURCE_TYPES = {
    trainedAlgorithmicMedia: "Created by a generative AI model",
    compositeWithTrainedAlgorithmicMedia: "Composite that includes AI-generated media",
    algorithmicMedia: "Created by an algorithm (not trained on data)",
    digitalCapture: "Captured with a camera or scanner",
    computationalCapture: "Captured with computational photography",
    negativeFilm: "Scanned from film",
    positiveFilm: "Scanned from a slide or transparency",
    print: "Scanned from a print",
    humanEdits: "Edited by a person",
    compositeCapture: "Composite of captured images",
    compositeSynthetic: "Composite of synthetic elements",
    digitalCreation: "Created digitally by a person",
    digitalArt: "Digital art created by a person",
    virtualRecording: "Recorded in a virtual environment",
    trainedAlgorithmicData: "Data produced by a model",
    screenCapture: "Screen capture",
    empty: "Not stated",
  };
  function describeSourceType(uri) {
    if (!uri) return null;
    const key = String(uri).split("/").pop();
    return SOURCE_TYPES[key] || `Source type: ${key}`;
  }

  /**
   * Explains why Content Credentials failed validation, from the C2PA status codes. An expired
   * signing certificate (common on phone photos checked months later) is not evidence of tampering
   * and must not be described as such; a data-hash mismatch is.
   */
  function describeInvalidCredentials(codes = []) {
    const list = codes.filter(Boolean);
    const has = re => list.some(c => re.test(c));
    const shown = list.join(", ") || "validation failed";
    if (has(/^assertion\.dataHash\.mismatch$|^assertion\.(?:bmff|boxes)Hash\.mismatch$/)) {
      return { title: "Content Credentials are invalid: the image data was changed after signing",
        detail: `The pixels no longer match the hash that was signed (${shown}). The file was edited, re-encoded or replaced after its credentials were attached, so every recorded claim is unverified.` };
    }
    if (has(/^signingCredential\.expired$/) && !has(/mismatch|untrusted|revoked|invalid/)) {
      return { title: "Content Credentials signed with a certificate that has since expired",
        detail: `The signing certificate had expired by the time of this check and the file carries no trusted timestamp, so the signature cannot be confirmed today (${shown}). This is common for phone photos checked months later and is not by itself a sign of tampering, but the recorded claims below are unverified.` };
    }
    if (has(/^signingCredential\.revoked$/)) {
      return { title: "Content Credentials signed with a revoked certificate",
        detail: `The signing certificate has been revoked by its issuer (${shown}), so the signature can no longer be relied on. Treat every recorded claim as unverified.` };
    }
    return { title: "Content Credentials are invalid",
      detail: `The signature or the signed data does not check out (${shown}). The file may have been altered after signing, or the credentials were tampered with. Treat every recorded claim as unverified.` };
  }

  /** Builds a normalized evidence card. */
  function evidence({ kind, status, statusText, title, detail, sourceLabel, sourceUrl, scope }) {
    return {
      kind: kind || KIND.UNKNOWN,
      status: status || STATUS.UNAVAILABLE,
      statusText: statusText || "",
      title: title || "",
      detail: detail || "",
      sourceLabel: sourceLabel || "",
      sourceUrl: safeHttpUrl(sourceUrl) || null,
      scope: scope || "",
    };
  }

  /** Maps a chrome.scripting / chrome.tabs error to a user-facing explanation. */
  function explainPageError(message, url) {
    const m = String(message || "");
    if ((url && isRestrictedUrl(url)) || /cannot access|must request permission|chrome:\/\/|extensions gallery|cannot be scripted/i.test(m)) {
      return "Chrome does not let extensions read this page (browser, Web Store, or local file pages). Open a regular web page and try again.";
    }
    if (/no tab with id|cannot find|tab was closed/i.test(m)) {
      return "The tab closed before the check finished. Reopen the page and try again.";
    }
    if (/frame was removed|no frame with id/i.test(m)) {
      return "The page was still loading or navigated away. Wait for it to finish loading and try again.";
    }
    return "The page could not be checked" + (m ? ` (${m}).` : ".") + " Reload the page and try again.";
  }

  /** Plain-text report for the clipboard. Sections are omitted when empty; quotes are clipped. */
  function summaryText(cards, meta = {}) {
    const clipQ = s => (s.length > 240 ? s.slice(0, 239) + "…" : s);
    const label = c => c.statusText || ({ found: "Found", missing: STATUS_LABEL.NOTHING_FOUND, invalid: STATUS_LABEL.INVALID, unavailable: STATUS_LABEL.COULD_NOT_CHECK })[c.status] || c.status;
    const line = (c, withLabel) => "- " + [withLabel ? label(c) : null, c.title, c.quote ? `“${clipQ(c.quote)}”` : null, c.sourceUrl ? `Source: ${c.sourceUrl}` : null, c.scope ? `Applies to: ${c.scope}` : null].filter(Boolean).join(" · ");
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

  // ---- Passage workflow helpers --------------------------------------------------------
  // A disclosure's own wording says what it covers. Checked in order: the narrow scopes first,
  // then "text", then "whole" when the line names nothing in particular.
  const SCOPE_RULES = [
    ["images", /\b(?:illustrations?|images?|photos?|photographs?|artwork|graphics?|cover|header image|thumbnails?)\b/i],
    ["translation", /\btranslat/i],
    ["audio", /\b(?:audio|narration|narrated|voice|voice-?over|podcast)\b/i],
    ["summary", /\b(?:summary|summaries|key takeaways|tl;?dr)\b/i],
    ["text", /\b(?:article|post|story|text|piece|written|drafted|essay|report)\b/i],
  ];
  /** What a disclosure line says it covers: images, translation, audio, summary, text, or whole. */
  function disclosureScope(line) {
    const s = String(line || "");
    for (const [scope, re] of SCOPE_RULES) if (re.test(s)) return scope;
    return "whole";
  }
  const SCOPE_TEXT = Object.freeze({
    images: "Images in this article only", translation: "The translation only", audio: "The audio version only",
    summary: "The summary only", text: "This article's text", whole: "This article",
  });
  /** Card wording for a scope from disclosureScope. */
  function scopeText(scope) { return SCOPE_TEXT[scope] || SCOPE_TEXT.whole; }
  /** True when a disclosure with this scope applies to the article's text (and so to a passage of it). */
  function scopeCoversText(scope) { return scope === "text" || scope === "whole"; }

  /** ISO date (YYYY-MM-DD) from any parseable date string, else null. */
  function normaliseDate(value) {
    if (!value || typeof value !== "string") return null;
    const s = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const t = Date.parse(s);
    if (Number.isNaN(t)) return null;
    const d = new Date(t);
    // With an explicit zone the instant is known, so read it in UTC; otherwise the string was a
    // local calendar date and UTC could land on the day before or after.
    const zoned = /(?:Z|[+-]\d{2}:?\d{2}|\b(?:UTC|GMT)\b)\s*$/i.test(s);
    const pad = n => String(n).padStart(2, "0");
    return zoned
      ? d.toISOString().slice(0, 10)
      : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  /** "Published X, updated Y" from normalised dates; the updated part is dropped when absent or equal. */
  function describeDates({ published, modified } = {}) {
    // An "updated" date that is not after the published date is metadata noise, not an update.
    if (published && modified && modified > published) return `Published ${published}, updated ${modified}`;
    if (published) return `Published ${published}`;
    if (modified) return `Updated ${modified}`;
    return null;
  }

  return {
    KIND, STATUS, STATUS_LABEL, MAX_LINE, MENU_PASSAGE, MENU_IMAGE, pendingRequestFromMenuClick, isPendingActionable,
    findDisclosure, safeHttpUrl, parseYouTubeUrl, isSingleUrl, isRestrictedUrl, youTubeEntryType, parseYouTubeWatchHtml,
    detectC2PA, sniffFormat, describeSourceType, describeInvalidCredentials, detectPlatform, platformById, PLATFORMS, evidence, explainPageError,
    summaryText,
    disclosureScope, scopeText, scopeCoversText, normaliseDate, describeDates,
  };
});
