// What the pages say when Stellar RPC does not answer.
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { TxFailed, commit, pointBytes, scValToNative, type Rpc } from "@payday/core";
import { t } from "./harness.ts";
import { NEW } from "../src/config.ts";
import { newPageLoad, setBook, getBook } from "../src/lib/book.ts";
import { createCompany, joinVault, lockFromStellar, prepareAndSign, type EmployerKeys, type Who } from "../src/lib/engine.ts";
import { explain } from "../src/lib/errors.ts";
import { afterSent, settledProblem } from "../src/lib/job.ts";
import { WalletKeys } from "../src/lib/keys.ts";
import { loadSalaries, saveSalaries } from "../src/lib/salary-store.ts";
import { markPending, readPending, settlePending } from "../src/lib/pending.ts";
import { checkExistingAccount } from "../src/lib/wallet-keys.ts";
import { connectWallet } from "../src/lib/wallet.ts";

const T = NEW.contracts.token;
const VAULT = "CC7WD4O3HI44SQBERPQTQB5THPBLACNAAQLI2JBYK3FMMLU7D5ZBXYZE";
const A = Keypair.random().publicKey();
const down = new Error("HTTP 500");
const reads = (f: (fn: string) => unknown, more: object = {}) => ({ view: async (_c: string, fn: string) => f(fn), ...more }) as unknown as Rpc;
const fail = () => { throw down; };
const keys = await WalletKeys.from(new Uint8Array(64).fill(3), T);
const u = { hash: "abc", until: 1 };
const why = explain(new Error("fetch failed"));

await t("a lost result is unknown: it is asked again, never sent again", async () => {
  const p = await settledProblem(() => Promise.reject(down), u, why);
  assert.equal(p.sent, "unknown");
  assert.equal(p.retryText, "Check again");
  assert.doesNotMatch(p.message, /nothing was sent/i);
  assert.match(p.details, /abc/);
});
await t("only a decided transaction is said to be sent or not", async () => {
  assert.equal((await settledProblem(async () => "SUCCESS", u, why)).sent, "yes");
  assert.match((await settledProblem(async () => "NOT_SENT", u, why)).message, /Nothing was sent/);
  assert.match((await settledProblem(async () => "FAILED", u, why)).message, /failed on Stellar/);
  assert.equal((await settledProblem(async () => "TOO_OLD", u, why)).sent, "unknown");
});
await t("a read that fails after a confirmed transaction does not say that nothing was sent", () => {
  assert.match(why.message, /Nothing was sent/);
  assert.match(afterSent(why).message, /went through/);
  assert.doesNotMatch(afterSent(why).message, /nothing was sent/i);
});
await t("a pending withdrawal stays recorded while the account can't be read", async () => {
  const c = (v: bigint) => pointBytes(commit(v, 1n));
  const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
  const p = { kind: "withdraw" as const, hash: "h", until: 1, before: hex(c(10n)), after: hex(c(4n)) };
  markPending(T, A, p);
  await assert.rejects(settlePending(reads(fail, { outcome: async () => "TOO_OLD" }), T, A));
  assert.deepEqual(readPending(T, A), p);
  await assert.rejects(settlePending(reads(fail, { outcome: fail }), T, A));
  assert.deepEqual(readPending(T, A), p);
  const acct = () => ({ spending_public_key: c(1n), viewing_public_key: c(1n), spendable_commitment: c(4n), receiving_commitment: c(1n), auditor_id: 1 });
  assert.equal((await settlePending(reads(acct, { outcome: async () => "TOO_OLD" }), T, A)).state, "done");
  assert.equal(readPending(T, A), null);
});
await t("an account that can't be read is not called new, and nobody joins over it", async () => {
  await assert.rejects(checkExistingAccount(reads(fail), T, A, keys), /500/);
  assert.equal(await checkExistingAccount(reads(() => { throw new TxFailed("Error(Contract, #3501)", undefined, 3501); }), T, A, keys), "new");
  const sent: string[] = [];
  await assert.rejects(joinVault(reads(fail, { send: async (_s: unknown, _o: unknown, l: string) => sent.push(l) }), { address: A, label: "you", signer: {} } as unknown as Who, await keys.account(), 1n, VAULT, new Uint8Array(32)), /500/);
  assert.deepEqual(sent, []);
});

const me = (await connectWallet()).address;
const who = { address: me, label: "you", signer: { publicKey: me } } as unknown as Who;
await t("a wallet's company that exists already is opened, not created again", async () => {
  newPageLoad();
  setBook({ version: 2, mode: "wallet", task: "pay", factory: NEW.contracts.factory, employer: { address: me }, workers: [], team: [] });
  const sent: string[] = [];
  const rpc = reads((fn) => (fn === "vault_address" ? VAULT : fn === "is_company" ? true : { name: "Chain Co", auditor_id: 7 }), { send: async (_s: unknown, _o: unknown, l: string) => sent.push(l) });
  await createCompany(rpc, who, "Typed again", { salt: new Uint8Array(32), vaultKeys: (v) => keys.vault(v), auditor: (v) => keys.companyAuditor(v) });
  assert.deepEqual(sent, []);
  assert.equal(getBook()!.company!.name, "Chain Co");
});
await t("while a signed plan's result is unknown, no new plan is made", async () => {
  setBook({ ...getBook()!, plan: { ids: [], data: [], deltas: [], signed: { hash: "h", until: 1, period: 202612 } } });
  await assert.rejects(prepareAndSign(reads(() => assert.fail("read on"), { outcome: fail }), who, {} as EmployerKeys, 202612, () => undefined), /500/);
});

await t("locking again mints only what is missing", async () => {
  setBook({ ...getBook()!, plan: undefined, team: [{ name: "Ann", worker: A, agreementId: 1, v: "2500000000000", rA: "05" }] });
  for (const [has, mints] of [[0n, [1_000_000_000_000n, 1_000_000_000_000n, 500_000_000_000n]], [2_000_000_000_000n, [500_000_000_000n]], [2_500_000_000_000n, []], [9_000_000_000_000n, []]] as const) {
    const got: unknown[] = [];
    const rpc = reads((fn) => (fn === "balance" ? has : [{ agreement_id: 1, worker: A }]), {
      send: async (_s: unknown, op: { body: { invokeHostFunctionOp: { hostFunction: { invokeContract: { args: Parameters<typeof scValToNative>[0][] } } } } }, label: string) => {
        if (label === "mint test dollars") got.push(scValToNative(op.body.invokeHostFunctionOp.hostFunction.invokeContract.args[1]!));
        return { hash: "h" };
      },
    });
    await lockFromStellar(rpc, who, 202612, true, () => undefined);
    assert.deepEqual(got, mints);
  }
});
await t("salaries the browser can't keep are reported, and nothing throws", async () => {
  assert.equal(await saveSalaries(keys, VAULT, { 1: { v: "5", rA: "05" } }), true);
  assert.deepEqual(await loadSalaries(keys, VAULT), { 1: { v: "5", rA: "05" } });
  const set = localStorage.setItem;
  localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
  assert.equal(await saveSalaries(keys, VAULT, { 1: { v: "6", rA: "05" } }), false);
  localStorage.setItem = set;
  assert.equal(await saveSalaries({ storeKey: fail } as unknown as WalletKeys, VAULT, {}), false);
});
