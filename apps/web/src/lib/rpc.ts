import { Rpc } from "@payday/core";
import { RPC_URL } from "../config.ts";

let shared: Promise<Rpc> | undefined;
/** One RPC client for the page. Reads go straight to Stellar RPC; there is no server. */
export function getRpc(): Promise<Rpc> {
  if (!shared) {
    const p = new Rpc(RPC_URL).init();
    shared = p;
    // A failed connection is not kept, or every later try would fail too.
    p.catch(() => {
      if (shared === p) shared = undefined;
    });
  }
  return shared;
}
