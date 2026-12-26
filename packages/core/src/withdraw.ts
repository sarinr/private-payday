// A worker moves part or all of their confidential balance to their own
// public account: `merge` folds the receiving balance into the spendable one,
// then `withdraw` debits a public amount with a real proof. The withdrawn
// amount is public on chain; withdrawing a whole salary reveals it.
import { Contract, scValToNative, xdr } from "@stellar/stellar-sdk";
import {
  DOMAIN,
  buildWithdrawWitness,
  decryptWithDomain,
  deriveSpendR,
  deriveTransferBlind,
  ecdh,
  encodeWithdrawData,
  pointFromBytes,
  type CircuitProver,
  type KeyPair,
} from "stellar-confidential-token-sdk";
import { addModQ, commit, fromBytes, pointBytes, type Point } from "./curve.ts";
import { sc, type Rpc, type Sent, type Signer } from "./chain.ts";
import { auditorKey, confidentialAccount, type Opening } from "./payment.ts";
import { fetchContractEvents, type SavedEvent } from "./verify.ts";

const decode = (b64: string) => scValToNative(xdr.ScVal.fromXDR(b64, "base64"));

/** Openings of an account's two confidential balances. */
export interface AccountState {
  spendable: Opening;
  receiving: Opening;
}

/**
 * Rebuilds an account's openings from the token's events, oldest first:
 * incoming transfers and deposits add to receiving, a merge moves receiving
 * into spendable, and each outgoing transfer or withdrawal sets spendable
 * from its encrypted balance and its sigma.
 */
export function recoverAccountState(events: SavedEvent[], token: string, account: string, vk: bigint): AccountState {
  let spendable: Opening = { v: 0n, r: 0n };
  let receiving: Opening = { v: 0n, r: 0n };
  for (const e of events) {
    if (e.contractId !== token) continue;
    const t = e.topics.map(decode);
    const kind = t[0];
    if (kind === "transfer" && t[2] === account) {
      const d = decode(e.data) as Record<string, Uint8Array>;
      const s = ecdh(vk, pointFromBytes(d.r_e_point!));
      const sigma = fromBytes(d.sigma!);
      receiving = {
        v: receiving.v + decryptWithDomain(fromBytes(d.v_tilde!), DOMAIN.TRANSFER_AMOUNT, s, sigma),
        r: addModQ(receiving.r, deriveTransferBlind(s, sigma)),
      };
    }
    if ((kind === "transfer" || kind === "withdraw") && t[1] === account) {
      const d = decode(e.data) as Record<string, Uint8Array>;
      const sigma = fromBytes(d.sigma!);
      spendable = { v: decryptWithDomain(fromBytes(d.b_tilde!), DOMAIN.ENCRYPTED_BALANCE, vk, sigma), r: deriveSpendR(vk, sigma) };
    } else if (kind === "deposit" && t[2] === account) {
      receiving = { v: receiving.v + BigInt(String((decode(e.data) as { amount?: unknown }).amount ?? decode(e.data))), r: receiving.r };
    } else if (kind === "merge" && t[1] === account) {
      spendable = { v: spendable.v + receiving.v, r: addModQ(spendable.r, receiving.r) };
      receiving = { v: 0n, r: 0n };
    }
  }
  return { spendable, receiving };
}

/** True iff `o` opens commitment `c`. */
const opens = (o: Opening, c: Point) => commit(o.v, o.r).equals(c);

/** The commitment of an opening, as hex (public). */
export const commitHex = (o: Opening) => Buffer.from(pointBytes(commit(o.v, o.r))).toString("hex");

export interface Withdrawal {
  /** The token's `WithdrawData` argument. */
  data: xdr.ScVal;
  /** Spendable opening after the withdrawal lands. */
  next: Opening;
}

/** Builds a withdrawal of `amount` from the spendable opening `state`, with a real proof and a fresh sigma. */
export async function buildWithdrawal(prover: CircuitProver, p: { keys: KeyPair; state: Opening; amount: bigint; auditorSender: Point }): Promise<Withdrawal> {
  if (p.amount <= 0n) throw new Error("the amount to withdraw must be more than 0");
  if (p.amount > p.state.v) throw new Error("the amount is more than your balance");
  const w = buildWithdrawWitness({ keys: p.keys, v: p.state.v, r: p.state.r, amount: p.amount, kAudS: p.auditorSender });
  const proof = await prover.prove(w.inputs);
  // The SDK builds the ScVal with its own copy of stellar-sdk; carry it over as XDR.
  const sdkVal = encodeWithdrawData(w, proof.proof) as unknown as { toXDR(f: "base64"): string };
  return { data: xdr.ScVal.fromXDR(sdkVal.toXDR("base64"), "base64"), next: { v: w.next.v, r: w.next.r } };
}

export interface WithdrawResult {
  mergeTx?: string;
  withdrawTx: string;
  /** Spendable balance left after the withdrawal, in the token's smallest unit. */
  left: bigint;
}

/**
 * The account's confidential balance, read and checked against chain: what
 * it can withdraw now (spendable plus receiving). Throws if the events RPC
 * still keeps do not open the on-chain balances.
 */
export async function withdrawableBalance(rpc: Rpc, token: string, account: string, keys: KeyPair, events?: SavedEvent[], known?: AccountState) {
  const acct = await confidentialAccount(rpc, token, account);
  // A state the caller already read and saved: used when it still opens the balances on chain.
  if (known && opens(known.spendable, acct.spendable) && opens(known.receiving, acct.receiving)) {
    return { state: known, total: known.spendable.v + known.receiving.v, auditorId: acct.auditorId };
  }
  const evs = events ?? (await fetchContractEvents(rpc, [token]));
  const st = recoverAccountState(evs, token, account, keys.vk);
  if (!opens(st.spendable, acct.spendable) || !opens(st.receiving, acct.receiving)) {
    throw new Error("your balance on chain does not match the payments Stellar RPC still keeps (about 7 days); load a wallet backup");
  }
  return { state: st, total: st.spendable.v + st.receiving.v, auditorId: acct.auditorId };
}

/** Merges if needed, then withdraws `amount` to the account itself. */
export async function withdrawToSelf(
  rpc: Rpc,
  prover: CircuitProver,
  p: { token: string; auditors: string; account: string; signer: Signer; keys: KeyPair; amount: bigint; known?: AccountState; validSecs?: number; onStep?: (s: "merging" | "proving" | "submitting") => void; onSigned?: (hash: string, until: number, expected: { before: string; after: string }) => void },
): Promise<WithdrawResult> {
  const bal = await withdrawableBalance(rpc, p.token, p.account, p.keys, undefined, p.known);
  if (p.amount > bal.total) throw new Error("the amount is more than your balance");
  let state = bal.state.spendable;
  let mergeTx: string | undefined;
  if (bal.state.receiving.v > 0n || bal.state.receiving.r !== 0n) {
    p.onStep?.("merging");
    const sent: Sent = await rpc.send(p.signer, new Contract(p.token).call("merge", sc.addr(p.account)), "merge");
    mergeTx = sent.hash;
    state = { v: state.v + bal.state.receiving.v, r: addModQ(state.r, bal.state.receiving.r) };
  }
  p.onStep?.("proving");
  const kAudS = await auditorKey(rpc, p.auditors, bal.auditorId);
  const w = await buildWithdrawal(prover, { keys: p.keys, state, amount: p.amount, auditorSender: kAudS });
  p.onStep?.("submitting");
  const op = new Contract(p.token).call("withdraw", sc.addr(p.account), sc.addr(p.account), sc.i128(p.amount), w.data);
  // The spendable commitment before and after: if RPC no longer keeps the transaction, the chain still tells.
  const before = commitHex(state);
  const sent = await rpc.send(p.signer, op, "withdraw", undefined, { onSigned: (h, u) => p.onSigned?.(h, u, { before, after: commitHex(w.next) }), validSecs: p.validSecs ?? 120 });
  return { mergeTx, withdrawTx: sent.hash, left: w.next.v };
}
