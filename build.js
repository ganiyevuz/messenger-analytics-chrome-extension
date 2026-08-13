#!/usr/bin/env node
/**
 * Produce the PRODUCTION extension package from the source tree.
 *
 * The source tree in `src/` IS the dev build: console logging on, localhost origins, and
 * the Instagram page-world network observer (`ig-net.js`) enabled. Load `extension/`
 * unpacked and everything works as during development.
 *
 * The production build differs deliberately:
 *   1. NO ig-net.js. The observer patches fetch/XHR/WebSocket inside instagram.com to read
 *      DM API responses. It is the single biggest Chrome-review and Instagram-ToS risk, and
 *      it is no longer needed: the peer's IGSID is resolved server-side from the @username
 *      via the official Graph API (apps/integrations/meta/threads.py). capture-instagram.js
 *      degrades to its DOM path automatically — its network listener simply never fires.
 *   2. Console logging off (DEBUG=false), so message text is never printed to a page console.
 *   3. Only production origins in host_permissions — no localhost, no .example placeholders.
 *   4. Non-standard manifest keys stripped.
 *
 * Usage:
 *   node build.js --api https://monitoring.jakhongir.dev --app https://monitoring.jakhongir.dev [--out dist]
 *   cd dist && zip -r ../messenger-analytics-<version>.zip .
 */
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
// Never shipped: the page-world network observer, plus the icon source and its render
// script — build tooling has no business inside a package submitted for review.
const EXCLUDED_SOURCES = new Set(["ig-net.js", "icon.svg", "build-icons.sh"]);

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const API = arg("api", "https://monitoring.jakhongir.dev").replace(/\/+$/, "");
const APP = arg("app", "https://monitoring.jakhongir.dev").replace(/\/+$/, "");
const OUT = path.join(ROOT, arg("out", "dist"));

function isProductionOrigin(pattern) {
  return !/localhost|127\.0\.0\.1|\.example\b/.test(pattern);
}

function buildManifest() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));

  const origins = new Set(
    (manifest.host_permissions || []).filter(isProductionOrigin));
  origins.add(`${API}/*`);
  origins.add(`${APP}/*`);
  manifest.host_permissions = [...origins];

  manifest.content_scripts = (manifest.content_scripts || [])
    // Drop the page-world network observer entirely.
    .filter((entry) => !(entry.js || []).some((f) => EXCLUDED_SOURCES.has(path.basename(f))))
    .map((entry) => {
      const { comment, ...rest } = entry; // strip non-standard keys
      // Point the session bridge at the production app only.
      rest.matches = rest.matches.map((m) =>
        /localhost|\.example\b/.test(m)
          ? (m.includes("5173") || m.includes("app.") ? `${APP}/*` : m)
          : m);
      rest.matches = [...new Set(rest.matches.filter(isProductionOrigin))];
      return rest;
    })
    .filter((entry) => entry.matches.length);

  return manifest;
}

function transform(filename, code) {
  let out = code;
  // Silence console logging in production — it would otherwise print message text.
  out = out.replace(/const DEBUG = true;/g, "const DEBUG = false;");
  if (filename === "config.js") {
    out = out
      .replace(/(DEFAULT_BASE_URL = )"[^"]*"/, `$1"${API}"`)
      .replace(/(DEFAULT_FRONTEND_URL = )"[^"]*"/, `$1"${APP}"`);
  }
  return out;
}

function copyDir(from, to, { transformJs = false } = {}) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      copyDir(path.join(from, entry.name), path.join(to, entry.name), { transformJs });
      continue;
    }
    if (EXCLUDED_SOURCES.has(entry.name)) {
      console.log(`  excluded  ${path.relative(ROOT, path.join(from, entry.name))}`);
      continue;
    }
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (transformJs && entry.name.endsWith(".js")) {
      fs.writeFileSync(target, transform(entry.name, fs.readFileSync(source, "utf8")));
    } else {
      fs.copyFileSync(source, target);
    }
  }
}

function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });

  const manifest = buildManifest();
  console.log(`Building production package v${manifest.version}`);
  console.log(`  api  ${API}`);
  console.log(`  app  ${APP}`);

  copyDir(path.join(ROOT, "src"), path.join(OUT, "src"), { transformJs: true });
  copyDir(path.join(ROOT, "icons"), path.join(OUT, "icons"));
  fs.writeFileSync(path.join(OUT, "manifest.json"),
                   JSON.stringify(manifest, null, 2) + "\n");

  // Fail loudly rather than shipping a package that leaks dev config.
  const shipped = JSON.stringify(manifest);
  if (/localhost|\.example\b/.test(shipped)) {
    throw new Error("dev origins survived into the production manifest");
  }
  for (const file of fs.readdirSync(path.join(OUT, "src"))) {
    if (!file.endsWith(".js")) continue;
    const code = fs.readFileSync(path.join(OUT, "src", file), "utf8");
    if (/const DEBUG = true;/.test(code)) {
      throw new Error(`debug logging still enabled in ${file}`);
    }
  }

  console.log(`\n✓ ${path.relative(process.cwd(), OUT)}`);
  console.log(`  host_permissions: ${manifest.host_permissions.join(", ")}`);
  console.log(`  content_scripts : ${manifest.content_scripts.length}`);
  console.log(`\nPackage for the store:`);
  console.log(`  cd ${path.relative(process.cwd(), OUT)} && zip -r ../messenger-analytics-${manifest.version}.zip .`);
}

main();
