// A withdrawal or private send that was signed but whose result this page
// has not seen (a reload, a lost connection). Before the same action can run
// again, the chain says whether the first one went through, so nothing is
// sent twice. Kept: the transaction hash, its deadline, and the public
// spendable commitments before and after it. No amount.
import { confidentialAccount, pointBytes, type Rpc } from "@payday/core";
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
 */
export async function settlePending(rpc: Rpc, token: string, account: string, onWait?: (p: Pending) => void): Promise<PendingOutcome> {
  const p = readPending(token, account);
  if (!p) return { state: "none" };
  for (;;) {
    const info = await rpc.txInfo(p.hash);
    if (info.status === "SUCCESS") {
      clearPending(token, account);
      return { state: "done", p };
    }
    if (info.status === "FAILED") {
      clearPending(token, account);
      return { state: "not-sent", p };
    }
    const now = Math.floor(Date.now() / 1000);
    if (p.until > 0 && now > p.until + 10) {
      if (info.oldestTime > 0 && p.until >= info.oldestTime) {
        clearPending(token, account);
        return { state: "not-sent", p };
      }
      const acct = await confidentialAccount(rpc, token, account).catch(() => null);
      const cur = acct ? hex(pointBytes(acct.spendable)) : "";
      clearPending(token, account);
      if (cur && cur === p.after) return { state: "done", p };
      if (cur && cur === p.before) return { state: "not-sent", p };
      return { state: "unknown", p };
    }
    onWait?.(p);
    await new Promise((r) => setTimeout(r, 4000));
  }
}
