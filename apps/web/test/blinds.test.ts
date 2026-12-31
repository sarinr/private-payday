// Two amounts offered to one worker never share a blinding value, and every salary can be typed in again.
import assert from "node:assert/strict";
import { Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import { TxFailed, commit, fromBytes, pointBytes, scValToNative, unhex, type Rpc } from "@payday/core";
import { H, scalarMul } from "stellar-confidential-token-sdk";
import { t } from "./harness.ts";
import { NEW } from "../src/config.ts";
import { setBook, getBook, newPageLoad, updateBook } from "../src/lib/book.ts";
import { recoverSalaries, sendOffers, type Who } from "../src/lib/engine.ts";
import { WalletKeys } from "../src/lib/keys.ts";
import { connectWallet } from "../src/lib/wallet.ts";

const VAULT = "CC7WD4O3HI44SQBERPQTQB5THPBLACNAAQLI2JBYK3FMMLU7D5ZBXYZE";
const W = Keypair.random().publicKey();
const keys = await WalletKeys.from(new Uint8Array(64).fill(9), NEW.contracts.token);
const me = (await connectWallet()).address;
const who = { address: me, label: "you", signer: { publicKey: me } } as unknown as Who;

interface OnChain { id: number; worker: string; c_agreed: Uint8Array; status: number; start_period: number }
const chain: OnChain[] = [];
/** Every commitment that was public, in failed transactions too. */
const seen: Uint8Array[] = [];
let fail = false;
const rpc = {
  view: async (_c: string, fn: string, args: Parameters<typeof scValToNative>[0][] = []) => {
    if (fn === "next_period") return 202701;
    if (fn === "live_agreements") return chain.filter((a) => a.status < 2).map((a) => a.id);
    if (fn === "get_agreement") {
      const a = chain.find((x) => x.id === Number(scValToNative(args[0]!)));
      if (!a) throw new TxFailed("Error(Contract, #4)", undefined, 4);
      return a;
    }
    const p = pointBytes(scalarMul(5n, H));
    if (fn === "confidential_balance") return { spending_public_key: p, viewing_public_key: p, spendable_commitment: p, receiving_commitment: p, auditor_id: 1 };
    throw new Error(fn);
  },
  send: async (_s: unknown, op: { body: unknown }) => {
    const args = (op as unknown as { body: { hostFunctionOp?: unknown; invokeHostFunctionOp?: { hostFunction: { invokeContract: { args: Parameters<typeof scValToNative>[0][] } } } } }).body;
    const offers = scValToNative(args.invokeHostFunctionOp!.hostFunction.invokeContract.args[0]!) as { worker: string; c_agreed: Uint8Array; start_period: number }[];
    for (const o of offers) seen.push(o.c_agreed);
    if (fail) throw new TxFailed("offer_agreements: FAILED", "h", undefined, "FAILED");
    const ids = offers.map((o) => chain.push({ id: chain.length + 1, worker: o.worker, c_agreed: o.c_agreed, status: 0, start_period: 202701 }));
    return { hash: "h", returnValue: nativeToScVal(ids, { type: "u32" }) };
  },
} as unknown as Rpc;

newPageLoad();
const offer = (v: bigint) => {
  updateBook((b) => (b.team = [{ name: "Ann", worker: W }]));
  return sendOffers(rpc, who, [{ index: 0, worker: W, v }], keys);
};
setBook({ version: 2, mode: "wallet", task: "pay", factory: NEW.contracts.factory, employer: { address: me }, workers: [], company: { name: "Co", vault: VAULT, auditorId: 1 }, team: [] });
const rA = () => getBook()!.team[0]!.rA!;
await t("after a decline, a new amount has a new blinding value", async () => {
  await offer(3000n);
  const first = rA();
  chain[0]!.status = 2;
  await offer(3500n);
  assert.notEqual(rA(), first);
});
await t("a failed offer sent again with another amount has a new blinding value; with the same amount, the same commitment", async () => {
  chain[1]!.status = 2;
  fail = true;
  await assert.rejects(offer(4000n));
  const first = rA();
  await assert.rejects(offer(4100n));
  assert.notEqual(rA(), first);
  fail = false;
  await offer(4000n);
  assert.equal(rA(), first);
  assert.deepEqual(seen.at(-1), seen.at(-3));
});
await t("a rehired worker with the same salary gets a new blinding value", async () => {
  const first = rA();
  chain[2]!.status = 4;
  await offer(4000n);
  assert.notEqual(rA(), first);
  assert.notDeepEqual(chain[3]!.c_agreed, chain[2]!.c_agreed);
});
await t("an offer already on chain is adopted, not sent twice", async () => {
  const n = seen.length;
  assert.deepEqual(await offer(4000n), [4]);
  assert.equal(seen.length, n);
});
await t("in a new browser the typed salary opens new and v0.3.0 agreements, and a wrong one does not", async () => {
  const old = await keys.oldAgreementBlind(VAULT, W);
  chain[3]!.status = 4;
  chain.push({ id: 5, worker: W, c_agreed: pointBytes(commit(5000n, old)), status: 1, start_period: 202701 });
  const got = await recoverSalaries(rpc, VAULT, keys, [{ id: 4, v: 4000n }, { id: 5, v: 5000n }, { id: 5, v: 5010n }, { id: 5, v: null }]);
  assert.equal(got[0]!.rA, rA());
  assert.equal(fromBytes(unhex(got[1]!.rA)), old);
  assert.deepEqual(got.slice(2), [null, null]);
  // A v0.3.0 offer is adopted too.
  assert.deepEqual(await offer(5000n), [5]);
});
await t("the r_a of agreements made with v0.3.0 has not changed", async () => {
  const k = await crypto.subtle.importKey("raw", new Uint8Array(64).fill(9), "HKDF", false, ["deriveBits"]);
  const enc = new TextEncoder();
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: enc.encode("private-payday/keys/v1"), info: enc.encode(`agreement-blind:${VAULT}:${W}`) }, k, 512);
  assert.equal(await keys.oldAgreementBlind(VAULT, W), fromBytes(new Uint8Array(bits)) % 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n);
});
