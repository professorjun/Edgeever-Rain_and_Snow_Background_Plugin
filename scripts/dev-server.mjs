import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, "..", "dist");
const port = Number(process.env.PORT || 4178);
const host = process.env.HOST || "127.0.0.1";

const MIME = {
  ".json": "application/json; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
};

const ALLOWED_FILES = new Set(["/manifest.json", "/main.js", "/styles.css", "/checksums.json"]);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${host}:${port}`);

  // CORS + Chrome Private Network Access headers so HTTPS EdgeEver can fetch localhost manifest
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Method Not Allowed");
    return;
  }

  if (!ALLOWED_FILES.has(url.pathname)) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found. Try /manifest.json");
    return;
  }

  try {
    const filePath = path.join(distDir, url.pathname.slice(1));
    const ext = path.extname(filePath);
    const body = await readFile(filePath);
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    if (req.method === "HEAD") {
      res.end();
    } else {
      res.end(body);
    }
  } catch {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Artifact missing. Run `npm run build` first.");
  }
});

server.listen(port, host, () => {
  console.log(`EdgeEver Liquid Glass dev server listening at http://${host}:${port}`);
  console.log(`Install Manifest URL in EdgeEver (/plugins -> 从链接安装):`);
  console.log(`  http://${host}:${port}/manifest.json`);
});
