// A wallet employer's tab closes between signing a payday plan and the moment it is set.
import assert from "node:assert/strict";
import { Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import { TxFailed, commit, newAccountKeys, planHash, pointBytes, scValToNative, toBytes32, type Plan, type Rpc } from "@payday/core";
import { H, randomScalar, scalarMul } from "stellar-confidential-token-sdk";
import { t } from "./harness.ts";
import { NEW } from "../src/config.ts";
import { getBook, newPageLoad, setBook, updateBook, type Book } from "../src/lib/book.ts";
import { discardPlan, prepareAndSign, uploadAndCheck, type EmployerKeys, type Who } from "../src/lib/engine.ts";
import { dropPlan, loadPlan, missingUploads } from "../src/lib/plan-store.ts";
import { write } from "../src/lib/store.ts";
import { workerProvers } from "../src/prover/client.ts";
import { connectWallet } from "../src/lib/wallet.ts";

const VAULT = "CC7WD4O3HI44SQBERPQTQB5THPBLACNAAQLI2JBYK3FMMLU7D5ZBXYZE";
const P = 202612;
const me = (await connectWallet()).address;
const who = { address: me, label: "you", signer: { publicKey: me } } as unknown as Who;
const fee = { address: Keypair.random().publicKey(), label: "fee", signer: { publicKey: "fee" } } as unknown as Who;
const vk = newAccountKeys(NEW.contracts.token, randomScalar());
const ek = { vault: async () => vk, companyAuditor: async () => 1n } as EmployerKeys;
workerProvers.transfer.prove = (async () => ({ proof: new Uint8Array(64).fill(7), publicInputs: [] })) as unknown as typeof workerProvers.transfer.prove;

// Ten payments, so the upload takes two transactions.
const team = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, worker: Keypair.random().publicKey(), v: 25_000_000_000n + BigInt(i) * 10_000_000n, rA: randomScalar() / 8n }));
const total = team.reduce((a, m) => a + m.v, 0n);
const point = pointBytes(scalarMul(5n, H));
const zero = pointBytes(commit(0n, 0n));

let plan: Plan | null = null;
let stop: string | null = null;
let approvals: string[] = [];
const u = (x: unknown) => Buffer.from(x as Uint8Array);
const rpc = {
  server: { getHealth: async () => ({ oldestLedger: 1, latestLedger: 9 }), getEvents: async () => ({ events: [], latestLedger: 9 }) },
  view: async (_c: string, fn: string, args: Parameters<typeof scValToNative>[0][] = []) => {
    if (fn === "get_plan") {
      if (!plan) throw new TxFailed("Error(Contract, #24)", undefined, 24);
      return structuredClone(plan);
    }
    if (fn === "get_items") return team.map((m) => ({ agreement_id: m.id, worker: m.worker, status: 0 }));
    if (fn === "get_key") return point;
    if (fn === "confidential_balance") {
      const isVault = scValToNative(args[0]!) === VAULT;
      return { spending_public_key: point, viewing_public_key: point, spendable_commitment: isVault ? pointBytes(commit(total, 0n)) : zero, receiving_commitment: zero, auditor_id: 1 };
    }
    throw new Error(fn);
  },
  txStatus: async () => "NOT_FOUND",
  send: async (s: { publicKey: string }, op: unknown, label: string, _a: unknown, opts?: { onSigned?: (h: string, u: number) => void }) => {
    const call = (op as { body: { invokeHostFunctionOp: { hostFunction: { invokeContract: { args: Parameters<typeof scValToNative>[0][] } } } } }).body.invokeHostFunctionOp.hostFunction.invokeContract;
    const args = call.args.map((a) => scValToNative(a)) as unknown[];
    if (s.publicKey === me) approvals.push(label);
    opts?.onSigned?.("hash", 1);
    if (stop === label) throw new Error("the tab closed");
    if (label === "sign_plan") plan = { period: P, ids: args[1] as number[], hashes: args[2] as Uint8Array[], uploaded: 0, checked: 0, paid: 0, start: zero, next_spend: zero, pay_by: 99n, signed_at: BigInt(approvals.length), armed_at: 0n };
    if (label === "discard_plan") {
      assert.equal(plan!.armed_at, 0n);
      plan = null;
    }
    if (label === "upload_plan") {
      for (const x of args[0] as { index: number; transfer_data: Uint8Array; delta: Uint8Array }[]) {
        assert.deepEqual(u(await planHash(x.transfer_data, BigInt(`0x${u(x.delta).toString("hex")}`))), u(plan!.hashes[x.index]));
        plan!.uploaded |= 1 << x.index;
      }
      if (stop === "second upload") throw new Error("the tab closed");
    }
    if (label === "check_plan") {
      plan!.checked = Math.min(plan!.ids.length, plan!.checked + (args[0] as number));
      if (plan!.checked === plan!.ids.length) plan!.armed_at = 5n;
    }
    return { hash: "h", ledger: 9, returnValue: nativeToScVal(0) };
  },
} as unknown as Rpc;

const book = (known = true): Book => ({
  version: 2, mode: "wallet", task: "pay", factory: NEW.contracts.factory, employer: { address: me }, workers: [], period: P,
  company: { name: "Co", vault: VAULT, auditorId: 1 }, team: team.map((m) => ({ name: "Ann", worker: m.worker, agreementId: m.id, ...(known ? { v: m.v.toString(), rA: Buffer.from(toBytes32(m.rA)).toString("hex") } : {}) })),
  vaultKept: JSON.stringify({ saved: { state: { v: { $b: total.toString(16) }, r: { $b: "0" } }, ledger: 9 } }),
});
const newTab = (known = false) => {
  sessionStorage.clear();
  newPageLoad();
  setBook(book(known));
};
const start = async () => {
  plan = null;
  approvals = [];
  dropPlan(VAULT, P);
  newTab(true);
  await prepareAndSign(rpc, who, ek, P, () => undefined);
};
const quiet = () => undefined;

await t("a tab closed after signing: a new tab uploads and sets payday, with no approval", async () => {
  await start();
  newTab();
  assert.equal(getBook()!.plan, undefined);
  assert.equal((await missingUploads(VAULT, plan!))?.length, 10);
  await uploadAndCheck(rpc, fee, quiet);
  assert.equal(plan!.armed_at, 5n);
  assert.deepEqual(approvals, ["sign_plan"]);
});
await t("the kept payments are removed once payday is set", () => assert.equal(loadPlan(VAULT, P), null));
await t("a tab closed after some uploads goes on with the rest", async () => {
  await start();
  stop = "second upload";
  await assert.rejects(uploadAndCheck(rpc, fee, quiet));
  stop = null;
  assert.equal(plan!.uploaded, 0xff);
  newTab();
  assert.deepEqual((await missingUploads(VAULT, plan!))?.map((x) => x.index), [8, 9]);
  await uploadAndCheck(rpc, fee, quiet);
  assert.equal(plan!.armed_at, 5n);
});
await t("what is kept holds no salary, blinding value or key", async () => {
  await start();
  const kept = localStorage.getItem(`payday.plan.v1.${VAULT}.${P}`)!;
  const o = JSON.parse(kept) as { data: string[]; deltas: string[] };
  assert.deepEqual(Object.keys(o).sort(), ["data", "deltas", "ids", "signed"]);
  const plain = [kept, ...o.data.map((d) => Buffer.from(d, "base64").toString("hex")), ...o.deltas].join().toLowerCase();
  const secrets = [["spending key", vk.sk], ["viewing key", vk.vk], ...team.flatMap((m) => [["r_a", m.rA], ["salary", m.v]] as const)] as const;
  for (const [what, secret] of secrets) {
    assert.ok(!plain.includes(Buffer.from(toBytes32(secret)).toString("hex")) && !plain.includes(secret.toString()), `the ${what} is in the kept plan`);
  }
});
await t("in another browser: the payments are missing, and a new plan replaces the lost one", async () => {
  dropPlan(VAULT, P);
  newTab();
  assert.equal(await missingUploads(VAULT, plan!), null);
  await assert.rejects(uploadAndCheck(rpc, fee, quiet), /not in this browser/);
  const lost = plan!.hashes[0];
  approvals = [];
  newTab(true);
  await discardPlan(rpc, who);
  await prepareAndSign(rpc, who, ek, P, quiet);
  await uploadAndCheck(rpc, fee, quiet);
  assert.deepEqual(approvals, ["discard_plan", "sign_plan"]);
  assert.notDeepEqual(plan!.hashes[0], lost);
  assert.equal(plan!.armed_at, 5n);
});
await t("in another browser with every payment uploaded, anyone can finish it", async () => {
  await start();
  plan!.uploaded = 0x3ff;
  dropPlan(VAULT, P);
  newTab();
  assert.deepEqual(await missingUploads(VAULT, plan!), []);
  await uploadAndCheck(rpc, fee, quiet);
  assert.equal(plan!.armed_at, 5n);
});
await t("a payday that is set is never discarded", async () => {
  approvals = [];
  await assert.rejects(discardPlan(rpc, who), /already set/);
  assert.deepEqual(approvals, []);
});
await t("payments of another plan are not taken for this one", async () => {
  await start();
  const old = loadPlan(VAULT, P)!;
  await discardPlan(rpc, who);
  assert.equal(loadPlan(VAULT, P), null);
  await prepareAndSign(rpc, who, ek, P, quiet);
  updateBook((b) => (b.plan = old));
  write("local", `payday.plan.v1.${VAULT}.${P}`, JSON.stringify(old));
  assert.equal(await missingUploads(VAULT, plan!), null);
});
