// Fails if dist/ breaks a Cloudflare Pages limit: 20,000 files, 25 MiB per
// file, 100 header rules and 2,000 characters per header line.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../dist", import.meta.url).pathname;
const files = [];
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    statSync(p).isDirectory() ? walk(p) : files.push({ path: p.slice(root.length + 1), size: statSync(p).size });
  }
};
walk(root);
const problems = [];
if (files.length > 20_000) problems.push(`${files.length} files (limit 20,000)`);
for (const f of files) if (f.size > 25 * 1024 * 1024) problems.push(`${f.path}: ${f.size} bytes (limit 25 MiB)`);
const headers = readFileSync(join(root, "_headers"), "utf8").split("\n");
if (headers.filter((l) => l && !l.startsWith(" ")).length > 100) problems.push("more than 100 header rules");
for (const l of headers) if (l.length > 2000) problems.push(`header line of ${l.length} characters (limit 2,000)`);
const largest = files.reduce((a, b) => (b.size > a.size ? b : a));
console.log(`${files.length} files, ${(files.reduce((s, f) => s + f.size, 0) / 1048576).toFixed(1)} MiB, largest ${largest.path} (${(largest.size / 1048576).toFixed(1)} MiB)`);
if (problems.length) {
  console.error(`Cloudflare Pages limits exceeded:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
