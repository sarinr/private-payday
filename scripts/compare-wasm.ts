// Shows that two builds of a contract differ only in their interface docs and
// metadata. Checks, for <old.wasm> against <new.wasm>:
// - every section other than custom and data sections is byte-identical
//   (types, imports, functions, memory, globals, exports, code, ...);
// - the data sections are identical once the 8-byte hash in each spec marker
//   is masked. Soroban SDK 28 writes a marker "SpEcV1" + the first 8 bytes of
//   SHA-256(spec entry XDR) into the data section for each exported type and
//   event, so the build can drop unused spec entries. The docs are part of
//   that XDR, so documenting a type changes its marker and nothing else;
// - every marker in each file names a spec entry of the same file;
// - custom sections (contractspecv0, contractmetav0, ...) are listed with sizes.
// Usage: pnpm exec tsx scripts/compare-wasm.ts <old.wasm> <new.wasm>
// Exit 0 when only docs, metadata and spec markers differ, 1 otherwise.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { contract } from "@stellar/stellar-sdk";

const NAMES = ["custom", "type", "import", "function", "table", "memory", "global", "export", "start", "element", "code", "data", "datacount"];
const MAGIC = Buffer.from("SpEcV1");

interface Section { id: number; name: string; body: Buffer }

function leb(buf: Buffer, pos: number): [number, number] {
  let result = 0, shift = 0, b: number;
  do {
    b = buf[pos++]!;
    result += (b & 0x7f) * 2 ** shift;
    shift += 7;
  } while (b & 0x80);
  return [result, pos];
}

function sections(buf: Buffer): Section[] {
  if (buf.readUInt32LE(0) !== 0x6d736100) throw new Error("not a wasm file");
  const out: Section[] = [];
  let pos = 8;
  while (pos < buf.length) {
    const id = buf[pos++]!;
    let size: number;
    [size, pos] = leb(buf, pos);
    const body = buf.subarray(pos, pos + size);
    let name = NAMES[id] ?? `unknown-${id}`;
    if (id === 0) {
      const [len, p] = leb(body, 0);
      name = `custom:${body.subarray(p, p + len).toString("utf8")}`;
    }
    out.push({ id, name, body });
    pos += size;
  }
  return out;
}

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest();

/** Marker hashes found in the data section, and the data with those hashes zeroed. */
function markers(data: Buffer): { found: string[]; masked: Buffer } {
  const masked = Buffer.from(data);
  const found: string[] = [];
  for (let i = masked.indexOf(MAGIC); i >= 0; i = masked.indexOf(MAGIC, i + MAGIC.length)) {
    found.push(masked.subarray(i + 6, i + 14).toString("hex"));
    masked.fill(0, i + 6, i + 14);
  }
  return { found, masked };
}

function load(path: string) {
  const buf = readFileSync(path);
  const secs = sections(buf);
  const data = secs.find((s) => s.name === "data")?.body ?? Buffer.alloc(0);
  const entryHashes = new Set(contract.Spec.fromWasm(buf).entries.map((e) => sha(e.toXDR()).subarray(0, 8).toString("hex")));
  return { secs, data, entryHashes, ...markers(data) };
}

const [oldPath, newPath] = process.argv.slice(2);
if (!oldPath || !newPath) {
  console.error("usage: pnpm exec tsx scripts/compare-wasm.ts <old.wasm> <new.wasm>");
  process.exit(2);
}
const a = load(oldPath), b = load(newPath);
let bad = false;
const runOf = (s: Section[]) => s.filter((x) => x.id !== 0 && x.name !== "data");
const ra = runOf(a.secs), rb = runOf(b.secs);
if (ra.length !== rb.length) bad = true;
for (let i = 0; i < Math.max(ra.length, rb.length); i++) {
  const x = ra[i], y = rb[i];
  const same = !!x && !!y && x.name === y.name && x.body.equals(y.body);
  if (!same) bad = true;
  console.log(`${same ? "identical" : "DIFFERS  "} ${(x ?? y)!.name.padEnd(9)} ${x?.body.length ?? "-"} -> ${y?.body.length ?? "-"} bytes`);
}
const dataSame = a.data.equals(b.data);
const maskedSame = a.masked.equals(b.masked);
if (!maskedSame) bad = true;
console.log(
  `${maskedSame ? "identical" : "DIFFERS  "} data      ${a.data.length} -> ${b.data.length} bytes` +
    (dataSame ? "" : maskedSame ? ` (only spec marker hashes differ: ${a.found.filter((h, i) => h !== b.found[i]).length} of ${b.found.length} markers)` : ""),
);
for (const [label, f] of [["old", a], ["new", b]] as const) {
  const orphan = f.found.filter((h) => !f.entryHashes.has(h));
  if (orphan.length) {
    bad = true;
    console.log(`${label}: ${orphan.length} spec marker(s) match no spec entry: ${orphan.join(", ")}`);
  } else console.log(`${label}: all ${f.found.length} spec markers match a spec entry`);
}
const custom = (s: Section[]) => s.filter((x) => x.id === 0).reduce<Record<string, number>>((m, x) => ((m[x.name] = (m[x.name] ?? 0) + x.body.length), m), {});
const ca = custom(a.secs), cb = custom(b.secs);
for (const n of new Set([...Object.keys(ca), ...Object.keys(cb)])) console.log(`custom    ${n.padEnd(24)} ${ca[n] ?? 0} -> ${cb[n] ?? 0} bytes`);
console.log(bad ? "RESULT: code or data differ beyond docs and metadata" : "RESULT: code identical; data identical except spec marker hashes; only docs and metadata changed");
process.exit(bad ? 1 : 0);
