import { Rpc } from "@payday/core";
import { RPC_URL } from "../config.ts";

let shared: Promise<Rpc> | undefined;
/** One RPC client for the page. Reads go straight to Stellar RPC; there is no server. */
export function getRpc(): Promise<Rpc> {
  shared ??= new Rpc(RPC_URL).init();
  return shared;
}
