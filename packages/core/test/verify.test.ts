// verifyRun's verdicts on a synthetic snapshot built with real commitments.
import { check } from "./harness.ts";
import { commit, pointBytes, subModQ, sumPoints, toBytes32 } from "../src/curve.ts";
import { computeRunFunding } from "../src/funding.ts";
import { evaluate, type Snapshot } from "../src/verify.ts";
import type { Deployment, Item } from "../src/vault.ts";

const dep: Deployment = {
  profile: "test",
  network: { name: "testnet", rpc: "", passphrase: "", protocol: 30 },
  reclaim_delay_secs: 300,
  contracts: { underlying: "U", underlying_kind: "test dollar", verifier: "VER", auditors: "AUD", token: "TOK", factory: "FAC" },
  wasm_hashes: { payday_vault: "aa", confidential_usdc: "bb", confidential_verifier_example: "cc" },
  verification_keys_sha256: { register: "r1", transfer: "t1" },
  auditor0_public_key: "",
};

function snapshot(): Snapshot {
  const ws = [
    { v: 4_000_0000000n, rA: 111n, rT: 999n, worker: "W1" },
    { v: 5_000_0000000n, rA: 222n, rT: 5n, worker: "W2" },
    { v: 6_000_0000000n, rA: 333n, rT: 77n, worker: "W3" },
  ];
  const f = computeRunFunding(ws);
  const items: Item[] = ws.map((w, i) => ({
    agreement_id: i + 1,
    worker: w.worker,
    c_agreed: pointBytes(commit(w.v, w.rA)),
    status: 1,
    c_transfer: pointBytes(commit(w.v, w.rT)),
    delta: toBytes32(subModQ(w.rT, w.rA)),
    settled_at: 1n,
  }));
  const agreements = Object.fromEntries(items.map((it) => [it.agreement_id, {
    id: it.agreement_id, worker: it.worker, c_agreed: it.c_agreed, status: 1, start_period: 202612, last_period: 0, accepted_at: 5n,
  }]));
  return {
    vault: "VAULT",
    period: 202612,
    now: 1_000,
    vaultWasmHash: "aa",
    isCompany: true,
    company: { employer: "E", name: "Acme", token: "TOK", usdc: "U", auditor_id: 1, reclaim_delay_secs: 300n, account_open: true },
    token: { wasmHash: "bb", verifier: "VER", auditor: "AUD", underlying: "U" },
    verifier: { wasmHash: "cc", admin: null, managerCount: 0, vkSha256: { register: "r1", transfer: "t1" } },
    run: {
      period: 202612, status: 3, pay_by: 2_000n, roster_len: 3, settled: 3, reclaimed: 0,
      c_sum: pointBytes(sumPoints(ws.map((w) => commit(w.v, w.rA)))!), total: f.total, r_sum: toBytes32(f.rSum),
      reopened: 0, opened_at: 1n, funded_at: 2n, closed_at: 3n,
    },
    items,
    agreements,
    transfers: Object.fromEntries(items.map((it) => [it.agreement_id, { txHash: `tx${it.agreement_id}`, tokenTransferToWorker: true, source: "rpc" as const }])),
  };
}

const status = (r: ReturnType<typeof evaluate>, id: number) => r.checks.find((c) => c.id === id)!.status;

const good = evaluate(snapshot(), dep);
check("honest run is VERIFIED", good.label === "VERIFIED", good.checks.map((c) => `${c.id}:${c.status}:${c.detail}`).join(" | "));
check("all seven checks pass", good.checks.filter((c) => c.status === "passed").length === 7);
check("reclaim delay 300 s is labelled a demo setting", good.company?.reclaimDelayNote === "demo setting");

// Wrong delta.
{
  const s = snapshot();
  s.items[1]!.delta = toBytes32(subModQ(6n, 222n));
  const r = evaluate(s, dep);
  check("wrong delta → FAILED (check 5)", r.result === "FAILED" && status(r, 5) === "failed");
}
// Wrong total.
{
  const s = snapshot();
  s.run!.total = s.run!.total - 10n;
  const r = evaluate(s, dep);
  check("wrong total → FAILED (check 4)", r.result === "FAILED" && status(r, 4) === "failed");
}
// Missing roster item.
{
  const s = snapshot();
  s.items.pop();
  const r = evaluate(s, dep);
  check("missing roster item → FAILED (check 4)", r.result === "FAILED" && status(r, 4) === "failed");
}
// Vault not made by our factory.
{
  const s = snapshot();
  s.isCompany = false;
  const r = evaluate(s, dep);
  check("vault not made by our factory → FAILED (check 1)", r.result === "FAILED" && status(r, 1) === "failed");
  check("…with a clear reason", r.checks.find((c) => c.id === 1)!.detail.includes("not created by this project's current factory"));
}
// Different vault code.
{
  const s = snapshot();
  s.vaultWasmHash = "ff";
  check("different vault code → FAILED (check 1)", evaluate(s, dep).result === "FAILED");
}
// Swappable verification keys.
{
  const s = snapshot();
  s.verifier.managerCount = 1;
  const r = evaluate(s, dep);
  check("verifier with a manager → FAILED (check 2)", r.result === "FAILED" && status(r, 2) === "failed");
}
{
  const s = snapshot();
  s.verifier.vkSha256.transfer = "zz";
  check("swapped transfer key → FAILED (check 2)", evaluate(s, dep).result === "FAILED");
}
// Agreement not accepted.
{
  const s = snapshot();
  s.agreements[2] = { ...s.agreements[2]!, accepted_at: 0n, status: 0 };
  const r = evaluate(s, dep);
  check("unaccepted agreement → FAILED (check 3)", r.result === "FAILED" && status(r, 3) === "failed");
}
// No token transfer in the settling transaction.
{
  const s = snapshot();
  s.transfers[3] = { txHash: "tx3", tokenTransferToWorker: false, source: "rpc" };
  const r = evaluate(s, dep);
  check("no token transfer in settling tx → FAILED (check 6)", r.result === "FAILED" && status(r, 6) === "failed");
}
// Events gone from RPC and no saved copy: 6 of 7 checks.
{
  const s = snapshot();
  s.transfers = {};
  const r = evaluate(s, dep);
  check("events unavailable → VERIFIED (6 of 7 checks)", r.label === "VERIFIED (6 of 7 checks)" && status(r, 6) === "not_checked", r.label);
  check("never a plain VERIFIED when check 6 is unchecked", r.label !== "VERIFIED");
}
// Saved copy is labelled.
{
  const s = snapshot();
  for (const k of Object.keys(s.transfers)) s.transfers[Number(k)]!.source = "saved copy";
  const r = evaluate(s, dep);
  const c6 = r.checks.find((c) => c.id === 6)!;
  check("saved copy → VERIFIED, check 6 labelled 'from saved copy'", r.label === "VERIFIED" && c6.detail.includes("from saved copy") && c6.source === "saved copy");
}
// Unfinished run.
{
  const s = snapshot();
  s.run!.status = 2;
  s.run!.settled = 2;
  s.items[2]!.status = 0;
  s.items[2]!.c_transfer = null;
  s.items[2]!.delta = null;
  delete s.transfers[3];
  const r = evaluate(s, dep);
  check("funded run with a pending item → INCOMPLETE", r.result === "INCOMPLETE" && status(r, 7) === "incomplete", r.label);
}
// Opened but not funded: the employer stopped before funding.
{
  const s = snapshot();
  s.run!.status = 0;
  s.run!.settled = 0;
  s.run!.total = 0n;
  for (const it of s.items) Object.assign(it, { status: 0, c_transfer: null, delta: null, settled_at: 0n });
  s.transfers = {};
  const r = evaluate(s, dep);
  check("opened, unfunded run → INCOMPLETE (check 4 not funded yet)", r.result === "INCOMPLETE" && status(r, 4) === "incomplete", r.label);
}
// No run for the period: the employer never opened one.
{
  const s = snapshot();
  s.run = null;
  s.items = [];
  const r = evaluate(s, dep);
  check("no run for the period → NO_RUN with one message, no failed checks", r.result === "NO_RUN" && /no payroll run for December 2026/.test(r.message ?? "") && r.checks.every((c) => c.status === "passed"), r.label);
}
// Reopened count is reported.
{
  const s = snapshot();
  s.run!.reopened = 2;
  check("reopened count is reported", evaluate(s, dep).run?.reopened === 2);
}
// Settled flag without payments.
{
  const s = snapshot();
  s.items[0]!.status = 0;
  const r = evaluate(s, dep);
  check("run Settled but an item unpaid → FAILED", r.result === "FAILED");
}

// 0.2: the vault's plan checks must use the token's own verifier, registry and address field.
{
  const F = new Uint8Array(32).fill(7);
  const with02 = (pc: { verifier: string; auditors: string; addr_f: Uint8Array } | "none") => {
    const s = snapshot();
    s.token = { ...s.token, addrF: F, planChecks: pc };
    return evaluate(s, dep);
  };
  check("plan checks equal to the token's: VERIFIED", with02({ verifier: "VER", auditors: "AUD", addr_f: F }).label === "VERIFIED");
  check("a 0.1 vault without plan checks is still VERIFIED", with02("none").label === "VERIFIED");
  const wrongV = with02({ verifier: "OTHER", auditors: "AUD", addr_f: F });
  check("plan checks with another verifier fail check 2", status(wrongV, 2) === "failed" && /another verifier/.test(wrongV.checks.find((c) => c.id === 2)!.detail));
  const wrongA = with02({ verifier: "VER", auditors: "OTHER", addr_f: F });
  check("plan checks with another auditor registry fail check 2", status(wrongA, 2) === "failed" && /another auditor registry/.test(wrongA.checks.find((c) => c.id === 2)!.detail));
  const wrongF = with02({ verifier: "VER", auditors: "AUD", addr_f: new Uint8Array(32).fill(8) });
  check("plan checks with another addr_f fail check 2", status(wrongF, 2) === "failed" && /address field/.test(wrongF.checks.find((c) => c.id === 2)!.detail));
}
