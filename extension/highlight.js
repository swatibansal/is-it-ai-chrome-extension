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
