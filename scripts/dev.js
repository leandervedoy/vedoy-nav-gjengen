"use strict";
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const port = Number(process.env.PORT || 3000);
process.env.APP_URL = process.env.NAV_GJENGEN_DEV_ORIGIN || `http://localhost:${port}`;
const assets = new Set(require("./assets"));
const community = require("../api/community");
const health = require("../api/health");
const mime = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json; charset=utf-8" };

http.createServer(async (request, response) => {
  const url = new URL(request.url, process.env.APP_URL);
  response.status = (code) => { response.statusCode = code; return response; };
  response.json = (value) => { response.setHeader("Content-Type", "application/json; charset=utf-8"); response.end(JSON.stringify(value)); };
  request.query = Object.fromEntries(url.searchParams);
  if (["/admin.html", "/admin"].includes(url.pathname)) {
    response.statusCode = 302;
    response.setHeader("Location", "/?admin=1");
    return response.end();
  }
  if (["/api/community", "/api/health"].includes(url.pathname)) {
    if (request.method === "POST") {
      try {
        let body = "";
        for await (const chunk of request) { body += chunk; if (Buffer.byteLength(body) > 32768) throw new Error("too large"); }
        request.body = JSON.parse(body);
      } catch { return response.status(400).json({ error: "Ugyldig JSON." }); }
    }
    return (url.pathname === "/api/health" ? health : community)(request, response);
  }
  try {
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
    const target = path.resolve(root, relative);
    if (!["GET", "HEAD"].includes(request.method) || !assets.has(relative) || !target.startsWith(`${root}${path.sep}`)) throw new Error("private");
    const body = await fs.readFile(target);
    response.setHeader("Content-Type", mime[path.extname(target)] || "application/octet-stream");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.end(request.method === "HEAD" ? undefined : body);
  } catch { response.statusCode = 404; response.end("Ikke funnet"); }
}).listen(port, "0.0.0.0", () => console.log(`NAV-gjengen kjører på http://localhost:${port}`));
