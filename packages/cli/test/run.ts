// payday verify output rules, on reports built from synthetic snapshots.
import { commit, computeRunFunding, evaluate, pointBytes, subModQ, sumPoints, toBytes32, type Deployment, type Item, type Snapshot, type VerificationReport } from "@payday/core";
import { BalanceUnknown } from "@payday/core";
import { vaultProblem } from "../src/plan-cmd.ts";
import { exitCode, formatReport } from "../src/verify-cmd.ts";

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.error(`  ✗ ${name} ${detail}`); }
};

const unopened = String((vaultProblem(new BalanceUnknown("x")) as Error).message);
check("prepare says why it can't open a vault, and what to do", /longer ago than Stellar RPC keeps/.test(unopened) && /somebody sent to the vault/.test(unopened) && /web app/.test(unopened) && /Nothing was signed/.test(unopened));
const readError = new Error("HTTP 500");
check("a read error is not explained as that", vaultProblem(readError) === readError);

const dep: Deployment = {
  profile: "test", network: { name: "testnet", rpc: "", passphrase: "", protocol: 30 }, reclaim_delay_secs: 300,
  contracts: { underlying: "U", underlying_kind: "test dollar", verifier: "VER", auditors: "AUD", token: "TOK", factory: "FAC" },
  wasm_hashes: { payday_vault: "aa", confidential_usdc: "bb", confidential_verifier_example: "cc" },
  verification_keys_sha256: { transfer: "t1" }, auditor0_public_key: "",
};

function snap(delay = 300n): Snapshot {
  const ws = [{ v: 4_000_0000000n, rA: 11n, rT: 99n, worker: "GW1" }, { v: 5_000_0000000n, rA: 22n, rT: 5n, worker: "GW2" }];
  const f = computeRunFunding(ws);
  const items: Item[] = ws.map((w, i) => ({ agreement_id: i + 1, worker: w.worker, c_agreed: pointBytes(commit(w.v, w.rA)), status: 1, c_transfer: pointBytes(commit(w.v, w.rT)), delta: toBytes32(subModQ(w.rT, w.rA)), settled_at: 1n }));
  return {
    vault: "CVAULT", period: 202612, now: 0, vaultWasmHash: "aa", isCompany: true,
    company: { employer: "GEMP", name: "Acme", token: "TOK", usdc: "U", auditor_id: 1, reclaim_delay_secs: delay, account_open: true },
    token: { wasmHash: "bb", verifier: "VER", auditor: "AUD", underlying: "U" },
    verifier: { wasmHash: "cc", admin: null, managerCount: 0, vkSha256: { transfer: "t1" } },
    run: { period: 202612, status: 3, pay_by: 9n, roster_len: 2, settled: 2, reclaimed: 0, c_sum: pointBytes(sumPoints(ws.map((w) => commit(w.v, w.rA)))!), total: f.total, r_sum: toBytes32(f.rSum), reopened: 0, opened_at: 1n, funded_at: 2n, closed_at: 3n },
    items,
    agreements: Object.fromEntries(items.map((it) => [it.agreement_id, { id: it.agreement_id, worker: it.worker, c_agreed: it.c_agreed, status: 1, start_period: 202612, last_period: 0, accepted_at: 5n }])),
    transfers: { 1: { txHash: "abc", tokenTransferToWorker: true, source: "rpc" }, 2: { txHash: "def", tokenTransferToWorker: true, source: "rpc" } },
  };
}

console.log("verify output");
{
  const r = evaluate(snap(), dep);
  const out = formatReport(r, "X");
  check("VERIFIED exits 0", r.label === "VERIFIED" && exitCode(r) === 0);
  check("prints the reclaim delay and labels 300 s a demo setting", out.includes("Reclaim delay: 300 s (demo setting"));
  check("does not print reopened when it is 0", !out.includes("Reopened"));
  check("prints no amounts per worker", !/4000|5000/.test(out.split("Workers")[1] ?? ""));
}
{
  const s = snap(30n * 86400n);
  s.run!.reopened = 2;
  const out = formatReport(evaluate(s, dep), "X");
  check("prints the reopened count when above 0", out.includes("Reopened after cancel: 2 time(s)"));
  check("no demo label for a 30-day delay", out.includes("Reclaim delay: 2592000 s") && !out.includes("demo setting"));
}
{
  const s = snap();
  s.transfers = {};
  const r = evaluate(s, dep);
  const out = formatReport(r, "X");
  check("check 6 unchecked → 'VERIFIED (6 of 7 checks)'", out.includes("Result: VERIFIED (6 of 7 checks)") && out.includes("(not checked)"));
  check("never a plain 'Result: VERIFIED' then", !/Result: VERIFIED\s*$/m.test(out));
}
{
  const s = snap();
  for (const k of [1, 2]) s.transfers[k]!.source = "saved copy";
  const out = formatReport(evaluate(s, dep), "X");
  check("saved copy is labelled 'from saved copy'", out.includes("from saved copy"));
}
{
  const s = snap();
  s.isCompany = false;
  const r = evaluate(s, dep);
  check("vault not made by our factory → FAILED, exit 1", r.label === "FAILED" && exitCode(r) === 1);
}
{
  const s = snap();
  s.run!.status = 2; s.run!.settled = 1; s.items[1]!.status = 0; s.items[1]!.c_transfer = null; s.items[1]!.delta = null; delete s.transfers[2];
  const r = evaluate(s, dep);
  check("unfinished run → INCOMPLETE, exit 2", r.label === "INCOMPLETE" && exitCode(r) === 2);
}
{
  const s = snap();
  s.run = null; s.items = []; s.agreements = {}; s.transfers = {};
  const r = evaluate(s, dep);
  const out = formatReport(r, "X");
  check("no run → NO_RUN, exit 4, one plain message and no FAIL lines", r.label === "NO_RUN" && exitCode(r) === 4 && out.includes("no payroll run for December 2026") && !out.includes("[FAIL]"), out);
}
{
  const r: VerificationReport = {
    result: "COULD_NOT_CHECK", label: "COULD_NOT_CHECK", message: "Stellar RPC did not answer when reading the vault, so nothing was concluded. Try again in a minute.",
    problem: { what: "the vault", error: "Failed to fetch" }, asset: { symbol: "", decimals: 7 }, vault: "CVAULT", period: 202612, company: null, run: null, checks: [], items: [],
  };
  const out = formatReport(r, "X");
  check("read error → COULD_NOT_CHECK, exit 3, with the error as details", exitCode(r) === 3 && out.includes("Details: Failed to fetch") && out.includes("Result: COULD_NOT_CHECK"));
}
console.log("demo preflight");
{
  const { estimate, BASELINE, FEE_CAP, MARGIN, FRIENDBOT_XLM } = await import("../src/preflight.ts");
  const normal = estimate(BASELINE.probe, BASELINE.probe);
  check("normal rent: estimate equals the measured costs", normal.estimate.employer === BASELINE.employer && normal.scale === 1);
  const surge = estimate(29_600_000n, BASELINE.probe); // the probe's price measured on testnet on 22 Dec 2026
  check("surge (~242×): every transaction stays under the fee cap with margin", surge.estimate.maxTx * MARGIN < FEE_CAP, String(surge.estimate.maxTx));
  check("surge: the employer fits in friendbot funding", surge.estimate.employer * MARGIN < FRIENDBOT_XLM, String(surge.estimate.employer));
  const extreme = estimate(BASELINE.probe * 5_000n, BASELINE.probe);
  check("5,000× rent: the demo refuses (fee cap)", extreme.estimate.maxTx * MARGIN > FEE_CAP);
  check("cheaper than baseline never lowers the estimate", estimate(1n, BASELINE.probe).estimate.employer === BASELINE.employer);
}
// The underlying of a deployment without our test dollar must be the asset contract of its code + issuer.
{
  const { underlyingAssetProblems } = await import("../src/demo.ts");
  const usdc = { code: "USDC", issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5", symbol: "USDC", decimals: 7 };
  const c: Deployment = { ...dep, network: { ...dep.network, passphrase: "Test SDF Network ; September 2015" }, contracts: { ...dep.contracts, underlying: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA" }, underlying_asset: usdc };
  check("Circle testnet USDC: the address is derived from USDC + issuer, no wasm", underlyingAssetProblems(c, null).length === 0);
  check("another address is refused", underlyingAssetProblems({ ...c, contracts: { ...c.contracts, underlying: "CA3HVVUDV7XSKWKHB6V34PWG4QFNTL7P7C6ZLLNU5FHDEX2AGJ3ZDI76" } }, null).length === 1);
  check("another issuer is refused", underlyingAssetProblems({ ...c, underlying_asset: { ...usdc, issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN" } }, null).length === 1);
  check("a wasm contract is refused", underlyingAssetProblems(c, "ab".repeat(32)).some((x) => x.includes("not a Stellar Asset Contract")));
  check("no asset named is refused", underlyingAssetProblems({ ...c, underlying_asset: undefined }, null).length === 1);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
