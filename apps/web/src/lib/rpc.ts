import { Rpc } from "@payday/core";
import { RPC_URL } from "../config.ts";

let shared: Promise<Rpc> | undefined;
/** One RPC client for the page. Reads go straight to Stellar RPC; there is no server. */
export function getRpc(): Promise<Rpc> {
  if (!shared) {
    const p = new Rpc(RPC_URL).init();
    shared = p;
    // A connection that failed is not kept: the next read tries again.
    p.catch(() => {
      if (shared === p) shared = undefined;
    });
  }
  return shared;
}
