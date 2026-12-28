// collectSnapshot and verifyRun against a fake RPC serving an honest run, with each read failing once,
// failing always, or answering "not found".
import { createHash } from "node:crypto";
import { nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { check } from "./harness.ts";
import { commit, pointBytes, subModQ, sumPoints, toBytes32 } from "../src/curve.ts";
import { computeRunFunding } from "../src/funding.ts";
import { TxFailed, type Rpc } from "../src/chain.ts";
import { EXIT_CODES, readPolicy, verifyRun, type VerificationResult } from "../src/verify.ts";
import type { Deployment } from "../src/vault.ts";

readPolicy.delayMs = () => 0;

const C = {
  vault: "CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS",
  factory: "CAD5KLANZ33BRT3W4IE2RJ7YR7MRHCF4TMCUH3HCUMPQTM5JCKBJNBDQ",
  token: "CCRGUXYMZRTHFIC6EO4WBKHODOMWW7AGI6JVIJ5VDNG4CBFRYPPK5FBN",
  verifier: "CA2OCYUQ5XH3O3IQUBRLSDIXNSDYSC64RVMP7WQPCASE35H4MKXQONVE",
  auditors: "CBTHIRCMGF7HP6L2UWNCDW32BMI6ZSC46LBFVFSQ6EDN4CB2UMFLRVPS",
  usdc: "CA3HVVUDV7XSKWKHB6V34PWG4QFNTL7P7C6ZLLNU5FHDEX2AGJ3ZDI76",
};
const WORKERS = ["GDM6GSHCAJO3A5INB7QEXJMXTREIWDEFJ232RFBDVM7IJEIMN4BRKDZ3", "GAGSW36UGAZEZ7JSKPEXHDL4GYF4E4CTZATNFDMXH3YHXMNBVB6RTZC6"];
const KEYS = { register: new Uint8Array([1, 2, 3]), transfer: new Uint8Array([4, 5, 6]) };
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

const dep: Deployment = {
  profile: "test",
  network: { name: "testnet", rpc: "", passphrase: "", protocol: 30 },
  reclaim_delay_secs: 300,
  contracts: { underlying: C.usdc, underlying_kind: "test dollar", verifier: C.verifier, auditors: C.auditors, token: C.token, factory: C.factory },
  wasm_hashes: { payday_vault: "aa", confidential_usdc: "bb", confidential_verifier_example: "cc" },
  verification_keys_sha256: { register: sha(KEYS.register), transfer: sha(KEYS.transfer) },
  auditor0_public_key: "",
};

const ws = [
  { v: 4_000_0000000n, rA: 111n, rT: 999n },
  { v: 5_000_0000000n, rA: 222n, rT: 5n },
];
const f = computeRunFunding(ws);
const items = ws.map((w, i) => ({
  agreement_id: i + 1,
  worker: WORKERS[i]!,
  c_agreed: pointBytes(commit(w.v, w.rA)),
  status: 1,
  c_transfer: pointBytes(commit(w.v, w.rT)),
  delta: toBytes32(subModQ(w.rT, w.rA)),
  settled_at: 2_000n + BigInt(i),
}));
const run = {
  period: 202612, status: 3, pay_by: 9_999_999_999n, roster_len: 2, settled: 2, reclaimed: 0,
  c_sum: pointBytes(sumPoints(ws.map((w) => commit(w.v, w.rA)))!), total: f.total, r_sum: toBytes32(f.rSum),
  reopened: 0, opened_at: 1n, funded_at: 2n, closed_at: 3n,
};
const sym = (s: string) => nativeToScVal(s, { type: "symbol" });
const addr = (a: string) => nativeToScVal(a, { type: "address" });
const events = items.flatMap((it) => [
  { txHash: `tx${it.agreement_id}`, ledger: 1400, contractId: C.vault, topic: [sym("item_settled"), nativeToScVal(202612, { type: "u32" }), nativeToScVal(it.agreement_id, { type: "u32" })], value: xdr.ScVal.scvVoid() },
  { txHash: `tx${it.agreement_id}`, ledger: 1400, contractId: C.token, topic: [sym("transfer"), addr(C.vault), addr(it.worker)], value: xdr.ScVal.scvVoid() },
]);

type Mode = "once" | "always" | "not found";
const network = () => new TypeError("Failed to fetch");
function notFound(name: string): Error {
  if (name === "view:get_run") return new TxFailed("Error(Contract, #15)", undefined, 15);
  if (name === "view:get_agreement") return new TxFailed("Error(Contract, #4)", undefined, 4);
  if (name.startsWith("wasm:") || name.startsWith("storage:")) return new Error(`contract ${name.split(":")[1]} not found (or archived)`);
  return new Error("HostError: Error(Storage, MissingValue)");
}

function fakeRpc(fail?: { name: string; mode: Mode }) {
  const calls = new Map<string, number>();
  const gate = (name: string) => {
    const n = (calls.get(name) ?? 0) + 1;
    calls.set(name, n);
    if (!fail || fail.name !== name) return;
    if (fail.mode === "always" || (fail.mode === "once" && n === 1)) throw network();
    if (fail.mode === "not found") throw notFound(name);
  };
  const views: Record<string, (args: xdr.ScVal[]) => unknown> = {
    get_company: () => ({ employer: "GEMP", name: "Acme", token: C.token, usdc: C.usdc, auditor_id: 1, reclaim_delay_secs: 300n, account_open: true }),
    is_company: () => true,
    get_run: () => run,
    get_items: () => items,
    get_agreement: (a) => {
      const id = Number(scValToNative(a[0]!));
      const it = items.find((x) => x.agreement_id === id)!;
      return { id, worker: it.worker, c_agreed: it.c_agreed, status: 1, start_period: 202612, last_period: 0, accepted_at: 5n };
    },
    symbol: () => "PTD",
    decimals: () => 7,
    get_admin: () => null,
    get_role_member_count: () => 0,
    get_verification_key: (a) => (Number(scValToNative(a[0]!)) === 0 ? KEYS.register : KEYS.transfer),
    // An earlier vault: the function does not exist.
    get_checks: () => {
      throw new Error("HostError: Error(WasmVm, MissingValue)");
    },
  };
  const rpc = {
    async view(_c: string, fn: string, args: xdr.ScVal[] = []) {
      gate(`view:${fn}`);
      return views[fn]!(args);
    },
    async contractWasmHash(c: string) {
      gate(`wasm:${c === C.vault ? "vault" : c === C.token ? "token" : "verifier"}`);
      return c === C.vault ? "aa" : c === C.token ? "bb" : "cc";
    },
    async instanceStorage(c: string) {
      gate(`storage:token`);
      void c;
      return new Map<string, unknown>([['["Verifier"]', C.verifier], ['["Auditor"]', C.auditors], ['["UnderlyingAsset"]', C.usdc]]);
    },
    server: {
      async getHealth() {
        gate("health");
        return { oldestLedger: 1000, latestLedger: 2000, oldestLedgerCloseTime: "0", latestLedgerCloseTime: "5000" };
      },
      async getEvents() {
        gate("events");
        return { events, cursor: undefined, latestLedger: 2000 };
      },
    },
  };
  return rpc as unknown as Rpc;
}

const verify = (fail?: { name: string; mode: Mode }, onCheck?: (id: number) => void) =>
  verifyRun(fakeRpc(fail), dep, C.vault, 202612, undefined, onCheck ? (c) => onCheck(c.id) : undefined);

{
  const seen: number[] = [];
  const r = await verify(undefined, (id) => seen.push(id));
  check("fake honest run → VERIFIED", r.result === "VERIFIED", `${r.label} ${r.checks.map((c) => c.status).join(",")}`);
  check("each of the seven checks is reported once before the verdict", seen.slice().sort().join() === "1,2,3,4,5,6,7", seen.join());
}

// What a read that keeps failing, or that returns "not found", must give.
const expectNotFound: Record<string, VerificationResult> = {
  "view:get_company": "FAILED",
  "view:is_company": "COULD_NOT_CHECK",
  "view:get_run": "NO_RUN",
  "view:get_items": "COULD_NOT_CHECK",
  "view:get_agreement": "FAILED",
  "view:symbol": "VERIFIED",
  "view:decimals": "VERIFIED",
  "view:get_admin": "VERIFIED",
  "view:get_role_member_count": "COULD_NOT_CHECK",
  "view:get_verification_key": "FAILED",
  "wasm:vault": "FAILED",
  "wasm:token": "FAILED",
  "wasm:verifier": "FAILED",
  "storage:token": "COULD_NOT_CHECK",
  health: "COULD_NOT_CHECK",
  events: "COULD_NOT_CHECK",
};
for (const [name, onNotFound] of Object.entries(expectNotFound)) {
  const once = await verify({ name, mode: "once" });
  const always = await verify({ name, mode: "always" });
  const nf = await verify({ name, mode: "not found" });
  check(`${name}: failing once → VERIFIED`, once.result === "VERIFIED", once.label);
  check(`${name}: failing always → COULD_NOT_CHECK, never FAILED`, always.result === "COULD_NOT_CHECK" && !!always.problem && always.checks.length === 0, always.label);
  check(`${name}: "not found" → ${onNotFound}`, nf.result === onNotFound, `${nf.label} ${nf.message ?? ""}`);
}
{
  const nf = await verify({ name: "view:get_run", mode: "not found" });
  check("no run → one clear message, no red checks", /no payroll run for December 2026/.test(nf.message ?? "") && nf.checks.every((c) => c.status === "passed"), nf.message);
  check("exit codes: COULD_NOT_CHECK 3, NO_RUN 4", EXIT_CODES.COULD_NOT_CHECK === 3 && EXIT_CODES.NO_RUN === 4);
}

{
  const { isTransient } = await import("../src/chain.ts");
  const browserErrors = [new TypeError("Failed to fetch"), new TypeError("NetworkError when attempting to fetch resource."), new TypeError("Load failed"), new Error("Network Error"), new Error("timeout of 30000ms exceeded"), Object.assign(new Error("signal timed out"), { name: "TimeoutError" })];
  check("browser network errors and timeouts are temporary", browserErrors.every(isTransient));
  check("a contract error is not temporary", !isTransient(new Error("HostError: Error(Contract, #20)")));
}
