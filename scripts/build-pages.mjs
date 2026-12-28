#!/usr/bin/env node
/**
 * Build the combined GitHub Pages bundle into ./dist/pages:
 *   - dist/pages/      <- ./website (product landing site)
 *   - dist/pages/app/  <- static hash-routed Fonths SPA (VITE_WEB_PREVIEW=1)
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const STATIC = join(ROOT, ".vercel", "output", "static");
const WEBSITE = join(ROOT, "website");
const OUT = join(ROOT, "dist", "pages");
const OUT_APP = join(OUT, "app");

function fail(msg) {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
}

console.log("[build-pages] Building static hash-routed Fonths web preview...");
const buildEnv = {
  ...process.env,
  TAURI_ENV_PLATFORM: "web",
  TAURI_ENV_FAMILY: "web",
  VITE_WEB_PREVIEW: "1",
};

const vite = spawnSync(
  process.execPath,
  [join(ROOT, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: ROOT, stdio: "inherit", env: buildEnv },
);
if ((vite.status ?? 1) !== 0) {
  fail("Vite static web preview build failed.");
}

const indexPath = join(STATIC, "index.html");
if (!existsSync(indexPath)) {
  fail(`Missing built SPA entrypoint at ${indexPath}`);
}
const html = readFileSync(indexPath, "utf8");
if (!html.includes("fm-root") || !/assets\/[^"' ]+\.js/.test(html)) {
  fail("Built index.html does not contain #fm-root and hashed assets/*.js bundle.");
}

console.log("[build-pages] Assembling dist/pages/...");
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT_APP, { recursive: true });
cpSync(WEBSITE, OUT, { recursive: true });
cpSync(STATIC, OUT_APP, { recursive: true });

const faviconSrc = join(ROOT, "public", "favicon.svg");
const faviconDest = join(OUT_APP, "favicon.svg");
if (existsSync(faviconSrc) && !existsSync(faviconDest)) {
  cpSync(faviconSrc, faviconDest);
}

console.log(`[build-pages] Ready: ${OUT} (landing page + /app/ live preview)`);
