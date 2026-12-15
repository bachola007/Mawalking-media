// Builds the PWA into dist/ (and, with --worker-only, just bundles the Worker for tests).
// Wrangler bundles the Worker itself on deploy; this script only builds the frontend.
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const workerOnly = process.argv.includes("--worker-only");

if (workerOnly) {
  // Bundle the Worker to plain ESM so the Node test suite can import it.
  await build({
    entryPoints: [join(root, "worker/index.ts")],
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    outfile: join(root, "build-test/worker.mjs"),
    logLevel: "warning",
  });
  process.exit(0);
}

const dist = join(root, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "assets"), { recursive: true });

const result = await build({
  entryPoints: [join(root, "web/src/main.tsx")],
  bundle: true,
  format: "esm",
  target: ["es2020", "safari15"],
  minify: true,
  sourcemap: true,
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  entryNames: "app-[hash]",
  outdir: join(dist, "assets"),
  metafile: true,
  loader: { ".css": "css" },
  external: ["/icons/*"], // served from web/public as-is
  logLevel: "warning",
});

// Static files (icons, manifest, service worker, _headers).
cpSync(join(root, "web/public"), dist, { recursive: true });

// Fill hashed file names into index.html.
const outputs = Object.keys(result.metafile.outputs).map((p) => p.slice(p.indexOf("dist/") + 4));
const js = outputs.find((p) => p.endsWith(".js"));
const css = outputs.find((p) => p.endsWith(".css"));
let html = readFileSync(join(root, "web/index.html"), "utf8");
html = html.replace("%APP_JS%", js).replace("%APP_CSS%", css ? `<link rel="stylesheet" href="${css}">` : "");
writeFileSync(join(dist, "index.html"), html);

// Give the service worker a build version so phones pick up new releases.
const version = createHash("sha256").update(js + (css || "")).digest("hex").slice(0, 10);
const swPath = join(dist, "sw.js");
const sw = readFileSync(swPath, "utf8")
  .replaceAll("__BUILD_VERSION__", version)
  .replaceAll("__APP_SHELL__", JSON.stringify(["/", js, css].filter(Boolean)));
// Safety net: a placeholder left in the service worker makes it crash on every phone,
// which silently breaks track alerts. Refuse to build rather than ship that.
if (/__[A-Z_]+__/.test(sw)) throw new Error("sw.js still contains a build placeholder: " + sw.match(/__[A-Z_]+__/)[0]);
try {
  new Function("self", "caches", "fetch", sw);
} catch (e) {
  throw new Error("sw.js has a syntax error after the build: " + e.message);
}
writeFileSync(swPath, sw);

const size = (f) => (readFileSync(join(dist, f)).length / 1024).toFixed(1) + " KB";
console.log(`Built dist/ (version ${version}): ${js} ${size(js)}${css ? `, ${css} ${size(css)}` : ""}`);
console.log("Files:", readdirSync(dist).join(", "));
