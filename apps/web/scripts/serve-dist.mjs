// Serves dist/ with the headers from dist/_headers and, like Cloudflare Pages
// without a 404.html, index.html for any path that is not a file, so tests see
// production behaviour.
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";

const root = join(process.cwd(), process.env.DIST ?? "dist");
const port = Number(process.env.PORT ?? 4173);
// Rules as in Cloudflare's _headers: a path line ("/*" or an exact path), then
// indented "Name: value" lines that apply to matching requests.
const rules = [];
for (const line of readFileSync(join(root, "_headers"), "utf8").split("\n")) {
  const m = /^\s+([A-Za-z-]+):\s*(.+)$/.exec(line);
  const detach = /^\s+! ([A-Za-z-]+)\s*$/.exec(line);
  if (m) rules.at(-1).headers[m[1]] = m[2];
  else if (detach) rules.at(-1).headers[detach[1]] = null;
  else if (line.trim()) rules.push({ path: line.trim(), headers: {} });
}
// Rules apply in file order; "! Name" removes a header set by an earlier rule.
const headersFor = (path) => {
  const out = {};
  for (const r of rules.filter((r) => r.path === "/*" || r.path === path)) {
    for (const [k, v] of Object.entries(r.headers)) if (v === null) delete out[k]; else out[k] = v;
  }
  return out;
};
const headers = rules.find((r) => r.path === "/*").headers;
// NO_ISOLATION=1 drops the cross-origin isolation headers, to test the one-thread fallback.
if (process.env.NO_ISOLATION) for (const h of ["Cross-Origin-Opener-Policy", "Cross-Origin-Embedder-Policy", "Cross-Origin-Resource-Policy"]) delete headers[h];
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".json": "application/json", ".svg": "image/svg+xml", ".txt": "text/plain" };

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  let file = normalize(join(root, decodeURIComponent(url.pathname)));
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, "index.html");
  res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream", ...headersFor(url.pathname) });
  res.end(readFileSync(file));
}).listen(port, () => console.log(`serving dist with production headers on http://localhost:${port}`));
