/**
 * Loopback-only static + HLS server.
 * Path must include access token — no open directory listing.
 */
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, normalize, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
  ".map": "application/json",
};

export function startLocalServer(opts) {
  const {
    host = "127.0.0.1",
    port,
    accessToken,
    hlsDir,
    coreDistDir,
    clientConfig = {},
    bridgePublicDir = join(__dirname, "public"),
  } = opts;

  const base = `/${accessToken}`;

  const server = createServer((req, res) => {
    try {
      const url = new URL(req.url || "/", `http://${host}`);
      // CORS preflight for cross-origin ESM (e.g. e2e viewer → vendor/core).
      if (req.method === "OPTIONS" && url.pathname.startsWith(base)) {
        res.writeHead(204, corsHeaders());
        res.end();
        return;
      }
      if (!url.pathname.startsWith(base)) {
        res.writeHead(403, { "content-type": "text/plain" });
        res.end("forbidden");
        return;
      }
      let rel = url.pathname.slice(base.length) || "/";
      if (rel === "/") rel = "/controller.html";

      // Injected runtime config (no secrets beyond what's needed to join).
      if (rel === "/bridge-config.js") {
        const body = `window.__BRIDGE_CFG__ = ${JSON.stringify(clientConfig)};\n`;
        res.writeHead(200, {
          "content-type": "text/javascript; charset=utf-8",
          "cache-control": "no-store",
          ...corsHeaders(),
        });
        res.end(body);
        return;
      }

      // HLS live segments
      if (rel.startsWith("/hls/")) {
        const name = rel.slice("/hls/".length).replace(/\\/g, "/");
        if (name.includes("..") || name.includes("/") || name.includes("\\")) {
          res.writeHead(400).end("bad path");
          return;
        }
        const file = join(hlsDir, name);
        return sendFile(res, file, { cors: true });
      }

      // @vcc/core dist — must allow cross-origin module import (viewer pages).
      if (rel.startsWith("/vendor/core/")) {
        const name = rel.slice("/vendor/core/".length).replace(/\\/g, "/");
        if (name.includes("..")) {
          res.writeHead(400).end("bad path");
          return;
        }
        return sendFile(res, join(coreDistDir, name), { cors: true });
      }

      // Bridge public assets (controller.html, vendor/hls.min.js, …)
      const safe = normalize(rel).replace(/^(\.\.[/\\])+/, "");
      const file = join(bridgePublicDir, safe);
      if (!file.startsWith(normalize(bridgePublicDir))) {
        res.writeHead(403).end("forbidden");
        return;
      }
      return sendFile(res, file, { cors: true });
    } catch (e) {
      res.writeHead(500).end(String(e?.message ?? e));
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const origin = `http://${host}:${port}${base}`;
      resolve({
        server,
        origin,
        controllerUrl: `${origin}/controller.html`,
        hlsUrl: `${origin}/hls/stream.m3u8`,
        close: () =>
          new Promise((resClose) => server.close(() => resClose())),
      });
    });
  });
}

function corsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "Content-Type",
  };
}

function sendFile(res, file, opts = {}) {
  if (!existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end("not found");
    return;
  }
  const ext = extname(file).toLowerCase();
  const type = MIME[ext] || "application/octet-stream";
  // HLS segments change often — short cache; HTML no-store
  const cache =
    ext === ".m3u8" || ext === ".ts"
      ? "no-cache"
      : ext === ".html"
        ? "no-store"
        : "public, max-age=60";
  res.writeHead(200, {
    "content-type": type,
    "cache-control": cache,
    "x-content-type-options": "nosniff",
    ...(opts.cors ? corsHeaders() : {}),
  });
  res.end(readFileSync(file));
}
