// recoverAccountState on token events built from real SDK witnesses (no
// proofs): two payments in, a merge, a partial withdrawal, then the rest.
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { H, buildTransferWitness, buildWithdrawWitness, pointToBytes, randomScalar, scalarMul } from "stellar-confidential-token-sdk";
import { check } from "./harness.ts";
import { commit, toBytes32 } from "../src/curve.ts";
import { newAccountKeys } from "../src/payment.ts";
import { recoverAccountState, type AccountState } from "../src/withdraw.ts";
import type { SavedEvent } from "../src/verify.ts";

const TOKEN = "CA57AIGKOBMVHMZZRIA5OIQH5YQEY44IAYMNHHXTUYMXJZLQZVVYOMIO";
const VAULT = "CDAR3XPM7XDU6GWQYZVGPN5MNYE2YNTKYVJZPFJ2UOVPQ472ODIH3MR3";
const WORKER = "GDM6GSHCAJO3A5INB7QEXJMXTREIWDEFJ232RFBDVM7IJEIMN4BRKDZ3";
const vault = newAccountKeys(TOKEN);
const worker = newAccountKeys(TOKEN);
const kAud = scalarMul(randomScalar(), H);

const b64 = (v: xdr.ScVal) => (v as unknown as { toXDR(f: "base64"): string }).toXDR("base64");
const sym = (s: string) => b64(nativeToScVal(s, { type: "symbol" }));
const addr = (a: string) => b64(nativeToScVal(a, { type: "address" }));
const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b));
const field = (x: bigint) => bytes(toBytes32(x));
const map = (o: Record<string, xdr.ScVal>) =>
  b64(xdr.ScVal.scvMap(Object.keys(o).sort().map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: o[k]! }))));

let ledger = 1;
const ev = (topics: string[], data: string): SavedEvent => ({ txHash: `tx${ledger}`, ledger: ledger++, contractId: TOKEN, topics, data });

// The vault starts with 10,000 and pays the worker 4,000 then 2,500.
let vaultState = { v: 10_000n, r: 0n };
const events: SavedEvent[] = [];
for (const amount of [4_000n, 2_500n]) {
  const w = buildTransferWitness({ keys: vault, v: vaultState.v, r: vaultState.r, amount, pvkB: worker.PVK, kAudR: kAud, kAudS: kAud, sigma: randomScalar() });
  vaultState = { v: w.next.v, r: w.next.r };
  events.push(ev([sym("transfer"), addr(VAULT), addr(WORKER)], map({ r_e_point: bytes(pointToBytes(w.payload.rE)), v_tilde: field(w.payload.vTilde), sigma: field(w.payload.sigma), b_tilde: field(w.payload.bTilde) })));
}
const opens = (s: AccountState["receiving"], v: bigint) => s.v === v;

let st = recoverAccountState(events, TOKEN, WORKER, worker.vk);
check("two payments in: receiving holds 6,500, spendable 0", opens(st.receiving, 6_500n) && st.spendable.v === 0n);

events.push(ev([sym("merge"), addr(WORKER)], b64(xdr.ScVal.scvVoid())));
st = recoverAccountState(events, TOKEN, WORKER, worker.vk);
check("after merge: spendable holds 6,500, receiving 0", st.spendable.v === 6_500n && st.receiving.v === 0n && st.receiving.r === 0n);
const afterMerge = st.spendable;

const w1 = buildWithdrawWitness({ keys: worker, v: afterMerge.v, r: afterMerge.r, amount: 1_000n, kAudS: kAud });
events.push(ev([sym("withdraw"), addr(WORKER), addr(WORKER)], map({ amount: nativeToScVal(1_000n, { type: "i128" }), sigma: field(w1.payload.sigma), b_tilde: field(w1.payload.bTilde), r_e_point: bytes(pointToBytes(w1.payload.rE)) })));
st = recoverAccountState(events, TOKEN, WORKER, worker.vk);
check("partial withdrawal: spendable opening is the witness's next opening (5,500)", st.spendable.v === 5_500n && st.spendable.r === w1.next.r && commit(st.spendable.v, st.spendable.r).equals(w1.next.cSpend));

const w2 = buildWithdrawWitness({ keys: worker, v: st.spendable.v, r: st.spendable.r, amount: 5_500n, kAudS: kAud });
events.push(ev([sym("withdraw"), addr(WORKER), addr(WORKER)], map({ amount: nativeToScVal(5_500n, { type: "i128" }), sigma: field(w2.payload.sigma), b_tilde: field(w2.payload.bTilde), r_e_point: bytes(pointToBytes(w2.payload.rE)) })));
st = recoverAccountState(events, TOKEN, WORKER, worker.vk);
check("full withdrawal: spendable is 0 and still opens the new commitment", st.spendable.v === 0n && commit(st.spendable.v, st.spendable.r).equals(w2.next.cSpend));
check("another account's keys read nothing", recoverAccountState(events, TOKEN, "GAGSW36UGAZEZ7JSKPEXHDL4GYF4E4CTZATNFDMXH3YHXMNBVB6RTZC6", worker.vk).receiving.v === 0n);
