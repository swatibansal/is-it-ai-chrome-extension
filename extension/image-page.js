// Right-click image verification ("Verify this image with IsItAI").
// fetchImageInPage runs inside the page, so it reads the file with the same cookies and cache the
// page used, and returns the bytes as base64. The popup then verifies them locally with verifyBytes;
// nothing leaves the device unless the user clicks a labelled hand-off button.
(() => {
  "use strict";
  const { STATUS_LABEL } = self.ContentEvidence;
  const MAX = 64 * 1024 * 1024;

  // Self-contained: injected with executeScript({ func }). No references to the enclosing scope.
  async function fetchImageInPage(url, max) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      // Same request the page made (cookies included); CORS hosts that reject credentials get a cookie-less retry.
      let res;
      try { res = await fetch(url, { credentials: "include", cache: "force-cache", signal: ctrl.signal }); }
      catch (first) { if (first?.name === "AbortError") throw first; res = await fetch(url, { credentials: "omit", cache: "force-cache", signal: ctrl.signal }); }
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      const type = res.headers.get("content-type") || "";
      if (type && !/^image\//i.test(type)) return { ok: false, error: "not-image" };
      const blob = await res.blob();
      if (blob.size > max) return { ok: false, error: "too-large" };
      const dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(r.error);
        r.readAsDataURL(blob);
      });
      return { ok: true, base64: String(dataUrl).split(",")[1] || "", contentType: type || blob.type, size: blob.size };
    } catch (err) {
      // A failed or opaque fetch is almost always a cross-origin block; a timeout is reported as such.
      return { ok: false, error: err?.name === "AbortError" ? "timed out" : "cross-site" };
    } finally {
      clearTimeout(timer);
    }
  }

  const decode = b64 => Uint8Array.from(atob(b64), ch => ch.charCodeAt(0));
  const nameOf = url => { try { return decodeURIComponent(new URL(url).pathname.split("/").pop() || "image"); } catch { return "image"; } };
  const hostOf = url => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };

  // Each failure is a distinct, explained "Could not check"; none of them is read as "no credentials".
  const REASONS = {
    "cross-site": ["The image host did not allow the page to read the file", "Save the image to your device and use the Image tab; verification then runs on the saved file."],
    "too-large": ["The image is larger than 64 MB", "Save it and use the Image tab if you still want to check it."],
    "not-image": ["The address did not return an image", "The link may point to a page or a redirect. Save the image and use the Image tab."],
    "timed out": ["The image took too long to load", "Try again once the page has finished loading."],
  };

  async function fetchFromPopup(url) {
    try {
      const res = await fetch(url, { credentials: "omit", cache: "force-cache" });
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      const type = res.headers.get("content-type") || "";
      if (type && !/^image\//i.test(type)) return { ok: false, error: "not-image" };
      const buf = await res.arrayBuffer();
      if (buf.byteLength > MAX) return { ok: false, error: "too-large" };
      return { ok: true, bytes: new Uint8Array(buf), contentType: type, size: buf.byteLength };
    } catch { return { ok: false, error: "cross-site" }; }
  }

  self.IsItAI.registerPending("image", async (request, tab, ui) => {
    const { evidence, KIND, STATUS } = ui;
    const url = request.srcUrl;
    const name = nameOf(url), host = hostOf(url);
    ui.renderCards([evidence({ kind: KIND.SIGNED, status: "loading", title: `Reading ${name} from the page…` })]);
    let [{ result } = {}] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [request.frameId || 0] }, func: fetchImageInPage, args: [url, MAX],
    });
    if (result?.error === "cross-site") {
      // Pages served with a sandbox CSP (raw.githubusercontent.com, some CDNs) cannot fetch even their own
      // images. The popup may: activeTab grants the checked tab's origin, so same-site images still work.
      result = await fetchFromPopup(url);
    }
    if (!result?.ok) {
      const [title, hint] = REASONS[result?.error] || [`The image could not be read (${result?.error || "unknown error"})`, "Save it and use the Image tab."];
      return [evidence({ kind: KIND.UNKNOWN, status: STATUS.UNAVAILABLE, statusText: STATUS_LABEL.COULD_NOT_CHECK, title, detail: hint,
        sourceUrl: url, sourceLabel: `${name} on ${host}`, scope: "This image file" })];
    }
    ui.renderCards([evidence({ kind: KIND.SIGNED, status: "loading", title: "Checking for Content Credentials on this device…" })]);
    const bytes = result.bytes || decode(result.base64);
    return ui.verifyBytes(bytes, { label: `${name} from ${host}`, name, mime: result.contentType, url });
  });
})();
