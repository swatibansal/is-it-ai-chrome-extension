// Source for the in-popup Content Credentials verifier. Bundled by tools/build-c2pa.mjs into
// vendor/c2pa-verifier.bundle.js, which popup.html loads before popup.js.
//
// The c2pa-web SDK normally spins its worker up from a blob: URL, which Manifest V3 forbids, and
// its workerSrc override only accepts https: URLs. The build script relaxes that check so we can
// point it at vendor/c2pa_worker.js inside the extension. Everything stays on this device.
import { createC2pa, Reader } from "@contentauth/c2pa-web";
import { Context } from "@contentauth/c2pa-utilities";

const INIT_TIMEOUT = 20000, READ_TIMEOUT = 30000;
let initPromise = null;
let c2pa = null, context = null;

const withTimeout = (promise, ms, what) => Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out`)), ms))]);

async function init() {
  if (initPromise) return initPromise;
  initPromise = withTimeout((async () => {
    const wasmUrl = chrome.runtime.getURL("vendor/c2pa_bg.wasm");
    const bytes = await (await fetch(wasmUrl)).arrayBuffer();
    const module = await WebAssembly.compile(bytes);
    c2pa = await createC2pa({ wasmSrc: module, workerSrc: new URL(chrome.runtime.getURL("vendor/c2pa_worker.js")) });
    context = new Context({ verify: { verifyTrust: false } });
    return true;
  })(), INIT_TIMEOUT, "verifier start-up").catch(err => { console.warn("Content Credentials verifier unavailable:", err?.message || err); return false; });
  return initPromise;
}

function summarise(store) {
  if (!store) return { found: false };
  const activeLabel = store.active_manifest || null;
  const manifests = store.manifests || {};
  const active = (activeLabel && manifests[activeLabel]) || Object.values(manifests)[0] || null;
  const results = store.validation_results?.activeManifest || null;
  const pick = list => (list || []).map(s => ({ code: s.code, explanation: s.explanation || null, url: s.url || null }));
  const failures = results ? pick(results.failure) : pick((store.validation_status || []).filter(s => s.success === false));
  const informational = results ? pick(results.informational) : [];
  const successes = results ? pick(results.success) : pick((store.validation_status || []).filter(s => s.success !== false));
  const sig = active?.signature_info || {};
  const agentName = a => (typeof a === "string" ? a : a?.name ? `${a.name}${a.version ? " " + a.version : ""}` : null);
  const actions = [];
  for (const assertion of active?.assertions || []) {
    if (!/^c2pa\.actions/.test(assertion.label)) continue;
    for (const a of assertion.data?.actions || []) {
      actions.push({ action: a.action, digitalSourceType: a.digitalSourceType || a.digital_source_type || null,
        softwareAgent: agentName(a.softwareAgent || a.software_agent), when: a.when || null, description: a.description || null });
    }
  }
  const generator = active?.claim_generator_info?.[0];
  return {
    found: true,
    validationState: store.validation_state || (failures.length ? "Invalid" : "Valid"),
    failures, informational, successCount: successes.length,
    activeLabel,
    manifestCount: Object.keys(manifests).length,
    title: active?.title || null,
    format: active?.format || null,
    claimGenerator: generator ? `${generator.name || ""}${generator.version ? " " + generator.version : ""}`.trim() : active?.claim_generator || null,
    signer: { issuer: sig.issuer || null, commonName: sig.common_name || null, time: sig.time || null, alg: sig.alg || null, certSerial: sig.cert_serial_number || null, revoked: sig.revocation_status === true },
    actions,
    ingredientCount: active?.ingredients?.length || 0,
    trustListUri: store.validation_results?.trustListUri || null,
  };
}

/**
 * @param {Uint8Array} bytes
 * @param {string} format MIME type
 * @returns {Promise<object|null>} summary, { found:false } when no manifest, { found:null, error } on failure,
 *   or null when the verifier could not start.
 */
async function verify(bytes, format) {
  if (!(await init())) return null;
  try {
    return await withTimeout((async () => {
      const blob = new Blob([bytes], { type: format || "application/octet-stream" });
      const reader = await Reader.fromBlob(c2pa, format || undefined, blob, context);
      if (!reader) return { found: false };
      try { return summarise(await reader.manifestStore()); } finally { await reader.free(); }
    })(), READ_TIMEOUT, "verification");
  } catch (err) {
    console.warn("Content Credentials verification failed:", err?.message || err);
    return { found: null, error: err?.message || String(err) };
  }
}

self.C2PAVerifier = { verify, available: init };
