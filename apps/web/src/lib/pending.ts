// A withdrawal or private send that was signed but whose result this page
// has not seen (a reload, a lost connection). Before the same action runs
// again, the chain says whether the first one went through, so nothing is
// sent twice. Only the transaction hash and its deadline are kept: no amount.
import type { Rpc } from "@payday/core";
import { readJson, remove, write } from "./store.ts";

export interface Pending {
  kind: "withdraw" | "send";
  hash: string;
  /** The last second the transaction can be included. */
  until: number;
  vault?: string;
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

export type PendingOutcome = { state: "none" } | { state: "done"; p: Pending } | { state: "not-sent"; p: Pending };

/**
 * Waits until the chain answers for the pending action: included (done), or
 * failed or past its deadline (not sent). Stellar transactions carry a
 * deadline, so after it a transaction that is not found can never land.
 */
export async function settlePending(rpc: Rpc, token: string, account: string, onWait?: (p: Pending) => void): Promise<PendingOutcome> {
  const p = readPending(token, account);
  if (!p) return { state: "none" };
  for (;;) {
    const s = await rpc.txStatus(p.hash);
    if (s === "SUCCESS") {
      clearPending(token, account);
      return { state: "done", p };
    }
    const now = Math.floor(Date.now() / 1000);
    if (s === "FAILED" || (p.until > 0 && now > p.until + 10)) {
      clearPending(token, account);
      return { state: "not-sent", p };
    }
    onWait?.(p);
    await new Promise((r) => setTimeout(r, 4000));
  }
}
