// SEP-55 build verification, from the chain. For each contract we built and
// deployed (factory, token, the official vault, the test dollar):
//   1. read the wasm hash the instance runs on testnet;
//   2. download that wasm from the ledger and check its sha256;
//   3. read `source_repo` (and `home_domain`) from its contractmetav0 section;
//   4. load the attestation for sha256:<hash> from that GitHub repository;
//   5. decode attestations[0].bundle.dsseEnvelope.payload (in-toto Statement);
//   6. check subject[0].digest.sha256 is the hash, and
//      predicate.buildDefinition.resolvedDependencies[0].uri is the repository;
//   7. print the commit it was built from.
// The same for the Circle testnet USDC deployment (factory, token, the run's
// vault); its underlying is a Stellar Asset Contract, checked by address.
// The verifier and auditor registry are OpenZeppelin example contracts that
// this project did not build; they are not attested and not checked here.
// GitHub's attestation API needs a token: any GitHub token works.
// Usage: GITHUB_TOKEN=$(gh auth token) pnpm check:build
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Asset, xdr } from "@stellar/stellar-sdk";
import { Rpc, checkFactoryWiring } from "@payday/core";
import { NETWORK, ROOT, loadDeployment } from "./lib/net.ts";

function leb(buf: Buffer, pos: number): [number, number] {
  let result = 0, shift = 0, b: number;
  do {
    b = buf[pos++]!;
    result += (b & 0x7f) * 2 ** shift;
    shift += 7;
  } while (b & 0x80);
  return [result, pos];
}

/** SEP-46 meta entries: every contractmetav0 custom section, as a stream of SCMetaEntry. */
export function contractMeta(wasm: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let pos = 8;
  while (pos < wasm.length) {
    const id = wasm[pos++]!;
    let size: number;
    [size, pos] = leb(wasm, pos);
    const body = wasm.subarray(pos, pos + size);
    pos += size;
    if (id !== 0) continue;
    const [len, p] = leb(body, 0);
    if (body.subarray(p, p + len).toString("utf8") !== "contractmetav0") continue;
    let q = p + len;
    const str = () => {
      const n = body.readUInt32BE(q);
      const s = body.subarray(q + 4, q + 4 + n).toString("utf8");
      q += 4 + Math.ceil(n / 4) * 4;
      return s;
    };
    while (q < body.length) {
      if (body.readUInt32BE(q) !== 0) throw new Error("unknown SCMetaEntry kind");
      q += 4;
      const k = str();
      out[k] = str();
    }
  }
  return out;
}

const dep = loadDeployment();
const circle = loadDeployment("testnet-circle");
const r = await new Rpc(NETWORK.rpc).init();
const targets: [string, string, string, typeof dep][] = [
  ["payday_factory", "factory", dep.contracts.factory, dep],
  ["confidential_usdc", "confidential token", dep.contracts.token, dep],
  ["payday_vault", "official vault", (dep as unknown as { official_run: { vault: string } }).official_run.vault, dep],
  ["demo_faucet", "test dollar (PTD)", dep.contracts.underlying, dep],
  ["payday_factory", "Circle USDC factory", circle.contracts.factory, circle],
  ["confidential_usdc", "Circle USDC confidential token", circle.contracts.token, circle],
  ["payday_vault", "Circle USDC run vault", (circle as unknown as { runs: { vault: string } }).runs.vault, circle],
];
// 0.2 deployments, once they exist.
const v02 = ["testnet-demo-v02", "testnet-circle-v02"].filter((n) => existsSync(join(ROOT, `deployments/${n}.json`))).map((n) => loadDeployment(n));
for (const d of v02) {
  const run = (d as unknown as { official_run?: { vault: string }; runs?: { vault: string } }).official_run?.vault ?? (d as unknown as { runs?: { vault: string } }).runs?.vault;
  targets.push(["payday_factory", `${d.profile} factory`, d.contracts.factory, d], ["confidential_usdc", `${d.profile} confidential token`, d.contracts.token, d]);
  if (run) targets.push(["payday_vault", `${d.profile} run vault`, run, d]);
  if (!d.underlying_asset) targets.push(["demo_faucet", `${d.profile} test dollar (PTD)`, d.contracts.underlying, d]);
}
const headers: Record<string, string> = { Accept: "application/vnd.github+json", "User-Agent": "payday-check-build" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

let bad = 0;
for (const [file, label, id, d] of targets) {
  const fail = (why: string) => {
    console.log(`FAIL ${label} ${id}: ${why}`);
    bad++;
  };
  const hash = await r.contractWasmHash(id);
  if (!hash) { fail("not a wasm contract"); continue; }
  const res = await r.server.getLedgerEntries(xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, "hex") })));
  const entry = res.entries[0];
  if (!entry) { fail(`code ${hash} not found on the ledger`); continue; }
  // js-xdr v4: union arms and struct fields are properties.
  const cc = (entry.val as unknown as { contractCode: { code: Uint8Array } }).contractCode;
  const wasm = Buffer.from(cc.code);
  const got = createHash("sha256").update(wasm).digest("hex");
  if (got !== hash) { fail(`downloaded code hashes to ${got}, not ${hash}`); continue; }
  if (d.wasm_hashes[file] !== hash) { fail(`runs ${hash}, the deployment file names ${d.wasm_hashes[file]}`); continue; }
  const meta = contractMeta(wasm);
  const m = /^github:([^/]+)\/([^/]+)$/.exec(meta.source_repo ?? "");
  if (!m) { fail(`no source_repo meta (found: ${Object.keys(meta).join(", ")})`); continue; }
  const [, user, repo] = m;
  const api = await fetch(`https://api.github.com/repos/${user}/${repo}/attestations/sha256:${hash}`, { headers });
  if (api.status === 404) { fail(`no attestation for sha256:${hash} in ${user}/${repo}`); continue; }
  if (!api.ok) { fail(`GitHub attestation API answered ${api.status}${process.env.GITHUB_TOKEN ? "" : " (set GITHUB_TOKEN, for example GITHUB_TOKEN=$(gh auth token))"}`); continue; }
  const body = (await api.json()) as { attestations?: { bundle: { dsseEnvelope: { payload: string } } }[] };
  const att = body.attestations?.[0];
  if (!att) { fail("no attestation"); continue; }
  const stmt = JSON.parse(Buffer.from(att.bundle.dsseEnvelope.payload, "base64").toString("utf8"));
  const subject = stmt.subject?.[0];
  const dep0 = stmt.predicate?.buildDefinition?.resolvedDependencies?.[0];
  if (subject?.digest?.sha256 !== hash) { fail(`attestation subject[0] is ${subject?.digest?.sha256}`); continue; }
  const repoUri = `git+https://github.com/${user}/${repo}`;
  if (typeof dep0?.uri !== "string" || !(dep0.uri === repoUri || dep0.uri.startsWith(`${repoUri}@`))) { fail(`attestation source is ${dep0?.uri}`); continue; }
  const workflow = stmt.predicate?.buildDefinition?.externalParameters?.workflow;
  console.log(
    `PASS ${label} ${id}\n     wasm ${hash} (${subject.name}), source_repo ${meta.source_repo}, home_domain ${meta.home_domain ?? "-"}\n     built from ${dep0.uri} commit ${dep0.digest?.gitCommit} by ${workflow?.path ?? "?"} (${body.attestations!.length} attestation(s) for this hash)`,
  );
}
// Circle testnet USDC is a Stellar Asset Contract, not our wasm: check the address instead.
{
  const a = circle.underlying_asset!;
  const derived = new Asset(a.code, a.issuer).contractId(circle.network.passphrase);
  const wasm = await r.contractWasmHash(circle.contracts.underlying);
  if (derived === circle.contracts.underlying && wasm === null) console.log(`PASS Circle testnet USDC ${derived}\n     Stellar Asset Contract of ${a.code}:${a.issuer} (address derived from code + issuer; no wasm to attest)`);
  else { console.log(`FAIL Circle testnet USDC: ${circle.contracts.underlying} vs derived ${derived}, wasm ${wasm}`); bad++; }
}
// 0.2: each factory gives vaults the token's own verifier, registry and address field.
for (const d of v02) {
  try {
    const problems = await checkFactoryWiring(r, d.contracts.factory, d.contracts.token);
    if (problems.length) {
      console.log(`FAIL ${d.profile} plan checks: ${problems.join("; ")}`);
      bad++;
    } else console.log(`PASS ${d.profile} plan checks: the factory's verifier, auditor registry and address field are the token's stored ones`);
  } catch (e) {
    console.log(`COULD NOT CHECK ${d.profile} plan checks: ${(e as Error).message}`);
    bad++;
  }
}
console.log(bad ? `${bad} contract(s) failed build verification` : `all ${targets.length} contracts: wasm from testnet matches a GitHub attestation from the source_repo`);
process.exit(bad ? 1 : 0);
