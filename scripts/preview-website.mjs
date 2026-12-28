#!/usr/bin/env node
/**
 * Zero-dependency local HTTP server for the Fonths product landing website.
 * Serves ./website on http://127.0.0.1:4173 (or PORT env override).
 */
import http from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const PAGES_DIR = join(ROOT, "dist", "pages");
const WEBSITE_DIR = existsSync(join(PAGES_DIR, "index.html")) ? PAGES_DIR : join(ROOT, "website");
const PORT = Number(process.env.PORT || 4173);
const HOST = "127.0.0.1";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const server = http.createServer((req, res) => {
  const reqPath = (req.url || "/").split("?", 1)[0];
  const relPath = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
  const safePath = normalize(join(WEBSITE_DIR, relPath));

  if (!safePath.startsWith(WEBSITE_DIR)) {
    res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  let filePath = safePath;
  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    filePath = join(filePath, "index.html");
  }

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }

  const mime = MIME_TYPES[extname(filePath).toLowerCase()] || "application/octet-stream";
  res.writeHead(200, { "content-type": mime });
  res.end(readFileSync(filePath));
});

server.listen(PORT, HOST, () => {
  console.log(`[Fonths Website] Serving ${WEBSITE_DIR} at http://${HOST}:${PORT}`);
});
