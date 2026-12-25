// The CSP must allow Circle's attestation API and every funding route's RPC,
// and nothing else beyond Stellar testnet, friendbot and the prover setup.
import { readFileSync } from "node:fs";
const headers = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");
const connect = /connect-src ([^;]+);/.exec(headers)[1].split(/\s+/);
const src = readFileSync(new URL("../../../packages/core/src/cctp.ts", import.meta.url), "utf8");
const rows = [...src.matchAll(/\{ name: "([^"]+)",[^\n]*rpc: "([^"]*)"[^\n]*\}/g)].filter((m) => !/unavailable:/.test(m[0]));
const need = ["https://iris-api-sandbox.circle.com", ...new Set(rows.filter((m) => m[2]).map((m) => new URL(m[2]).origin))];
const missing = need.filter((h) => !connect.includes(h));
const allowed = new Set(["'self'", "data:", "https://soroban-testnet.stellar.org", "https://friendbot.stellar.org", "https://crs.aztec.network", ...need]);
const extra = connect.filter((h) => !allowed.has(h));
if (missing.length || extra.length) {
  console.error(`CSP connect-src: missing ${missing.join(" ") || "none"}; not needed ${extra.join(" ") || "none"}`);
  process.exit(1);
}
console.log(`CSP connect-src allows exactly what the page uses (${connect.length} sources, ${rows.length} funding routes)`);
