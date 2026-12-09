// Bundles the c2pa-web SDK for the popup and copies its worker and wasm into extension/vendor/.
// Usage: npm run build:c2pa   (needs: npm i -D @contentauth/c2pa-web esbuild)
import { build } from "esbuild";
import { createRequire } from "node:module";
import { copyFileSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "package.json"));
const out = join(root, "extension", "vendor");
mkdirSync(out, { recursive: true });
const pkgDir = dirname(require.resolve("@contentauth/c2pa-web/package.json"));
const version = require("@contentauth/c2pa-web/package.json").version;

// The SDK only accepts https: worker URLs. Extension pages must load workers from their own
// chrome-extension: origin, so allow that scheme too. Fail loudly if the SDK changes shape.
const NEEDLE = 'if (r.protocol !== "https:")';
const PATCH = 'if (r.protocol !== "https:" && r.protocol !== "chrome-extension:")';
const patchWorkerSrc = {
  name: "patch-c2pa-worker-src",
  setup(b) {
    b.onLoad({ filter: /@contentauth[\\/]c2pa-web[\\/]dist[\\/]builder-.*\.js$/ }, args => {
      const src = readFileSync(args.path, "utf8");
      if (!src.includes(NEEDLE)) throw new Error(`c2pa-web ${version}: worker URL check not found; update tools/build-c2pa.mjs`);
      return { contents: src.replace(NEEDLE, PATCH), loader: "js" };
    });
  },
};

await build({
  entryPoints: [join(root, "extension", "verifier", "c2pa-verifier.src.js")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["chrome116"],
  minify: true,
  legalComments: "linked",
  plugins: [patchWorkerSrc],
  outfile: join(out, "c2pa-verifier.bundle.js"),
});

for (const [rel, name] of [["dist/c2pa_worker.js", "c2pa_worker.js"], ["dist/resources/c2pa_bg.wasm", "c2pa_bg.wasm"]]) {
  const src = join(pkgDir, rel);
  if (!existsSync(src)) throw new Error(`Missing ${rel} in @contentauth/c2pa-web@${version}`);
  copyFileSync(src, join(out, name));
}
const FILES = ["c2pa-verifier.bundle.js", "c2pa_worker.js", "c2pa_bg.wasm"];
writeFileSync(join(out, "c2pa-version.json"), JSON.stringify({ package: "@contentauth/c2pa-web", version, files: FILES }, null, 2) + "\n");

// A release zip must never ship without the verifier: the popup would fall back to
// "Credentials present, unverified" for every signed image. Fail the build instead.
for (const name of FILES) {
  const file = join(out, name);
  if (!existsSync(file) || statSync(file).size === 0) throw new Error(`build:c2pa: extension/vendor/${name} missing after build`);
}
console.log(`built extension/vendor/ from @contentauth/c2pa-web@${version}`);
