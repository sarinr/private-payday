// Private send: a worker pays another registered account from their hidden
// balance. The amount is hidden; the two addresses and the time are public.
import { Contract } from "@stellar/stellar-sdk";
import { buildTransferWitness, encodeTransferData, randomScalar, type CircuitProver, type KeyPair } from "stellar-confidential-token-sdk";
import { addModQ } from "./curve.ts";
import { sc, type Rpc, type Signer } from "./chain.ts";
import { auditorKey, confidentialAccount } from "./payment.ts";
import { commitHex, withdrawableBalance, type AccountState } from "./withdraw.ts";

export class SendRefused extends Error {}

export interface SendResult {
  mergeTx?: string;
  sendTx: string;
  left: bigint;
}

/** Checks a private send before any signature: registered recipient, not self, 0 < amount <= balance. */
export async function checkSend(rpc: Rpc, p: { token: string; account: string; to: string; amount: bigint; keys: KeyPair; known?: AccountState }) {
  if (p.to === p.account) throw new SendRefused("you cannot send to yourself");
  if (p.amount <= 0n) throw new SendRefused("the amount must be more than zero");
  let to;
  try {
    to = await confidentialAccount(rpc, p.token, p.to);
  } catch {
    throw new SendRefused("that address has no private balance on this token, so it cannot receive a private send");
  }
  const bal = await withdrawableBalance(rpc, p.token, p.account, p.keys, undefined, p.known);
  if (p.amount > bal.total) throw new SendRefused("the amount is more than your balance");
  return { to, bal };
}

/** Merges if needed, then sends `amount` privately to `to`. */
export async function sendPrivately(
  rpc: Rpc,
  prover: CircuitProver,
  p: { token: string; auditors: string; account: string; signer: Signer; keys: KeyPair; to: string; amount: bigint; known?: AccountState; validSecs?: number; onStep?: (s: "merging" | "proving" | "submitting") => void; onSigned?: (hash: string, until: number, expected: { before: string; after: string }) => void },
): Promise<SendResult> {
  const { to, bal } = await checkSend(rpc, p);
  let state = bal.state.spendable;
  let mergeTx: string | undefined;
  if (bal.state.receiving.v > 0n || bal.state.receiving.r !== 0n) {
    p.onStep?.("merging");
    mergeTx = (await rpc.send(p.signer, new Contract(p.token).call("merge", sc.addr(p.account)), "merge")).hash;
    state = { v: state.v + bal.state.receiving.v, r: addModQ(state.r, bal.state.receiving.r) };
  }
  p.onStep?.("proving");
  const [kAudR, kAudS] = await Promise.all([auditorKey(rpc, p.auditors, to.auditorId), auditorKey(rpc, p.auditors, bal.auditorId)]);
  const w = buildTransferWitness({ keys: p.keys, v: state.v, r: state.r, amount: p.amount, pvkB: to.viewingKey, kAudR, kAudS, sigma: randomScalar() });
  const proof = await prover.prove(w.inputs);
  const data = new Uint8Array(encodeTransferData(w, proof.proof).bytes());
  p.onStep?.("submitting");
  const op = new Contract(p.token).call("confidential_transfer", sc.addr(p.account), sc.addr(p.to), sc.bytes(data));
  const before = commitHex(state);
  const sent = await rpc.send(p.signer, op, "private send", undefined, { onSigned: (h, u) => p.onSigned?.(h, u, { before, after: commitHex(w.next) }), validSecs: p.validSecs ?? 120 });
  return { mergeTx, sendTx: sent.hash, left: w.next.v };
}
