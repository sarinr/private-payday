// A signed withdrawal or send whose result this page has not seen. The chain settles it before the action
// can run again. Kept: hash, deadline, and the public commitments before and after. No amount.
import { accountOrNull, pointBytes, type Rpc } from "@payday/core";
import { readJson, remove, write } from "./store.ts";

export interface Pending {
  kind: "withdraw" | "send";
  hash: string;
  /** The last second the transaction can be included. */
  until: number;
  vault?: string;
  /** Spendable commitment (hex) before the transaction, and the one it would leave. */
  before?: string;
  after?: string;
}

const key = (token: string, account: string) => `payday.pending.v1.${token}.${account}`;

export function markPending(token: string, account: string, p: Pending) {
  write("local", key(token, account), JSON.stringify(p));
}
export function clearPending(token: string, account: string) {
  remove("local", key(token, account));
}
export function readPending(token: string, account: string): Pending | null {
  return readJson<Pending>("local", key(token, account));
}

/** "unknown": RPC no longer keeps that time and the chain's balance does not decide it; the person must check. */
export type PendingOutcome = { state: "none" } | { state: "done"; p: Pending } | { state: "not-sent"; p: Pending } | { state: "unknown"; p: Pending };

const hex = (u: Uint8Array) => Array.from(u, (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * Waits until the chain answers for the pending action. Included: done.
 * Failed, or past its deadline while RPC still keeps that time: not sent.
 * Past its deadline and older than RPC keeps: the spendable commitment on
 * chain decides (the one it would leave: done; the one before it: not sent);
 * otherwise unknown. Nothing is said to be unsent unless that is certain.
 * When the chain can't be read it throws, and the record stays for the next try.
 */
export async function settlePending(rpc: Rpc, token: string, account: string, onWait?: (p: Pending) => void): Promise<PendingOutcome> {
  const p = readPending(token, account);
  if (!p) return { state: "none" };
  const o = await rpc.outcome(p.hash, p.until, () => onWait?.(p));
  if (o === "TOO_OLD") {
    const acct = await accountOrNull(rpc, token, account);
    const cur = acct ? hex(pointBytes(acct.spendable)) : "";
    clearPending(token, account);
    if (cur && cur === p.after) return { state: "done", p };
    if (cur && cur === p.before) return { state: "not-sent", p };
    return { state: "unknown", p };
  }
  clearPending(token, account);
  return { state: o === "SUCCESS" ? "done" : "not-sent", p };
}
