// The payments of a wallet employer's vault, kept encrypted in this browser: RPC drops events after
// about 7 days, and an auditor needs the older ones too.
import { fetchSettlementEvents, mergeRecords, paymentRecords, type PaymentRecord, type Rpc } from "@payday/core";
import { keepGet, keepPut } from "./keep.ts";
import type { WalletKeys } from "./keys.ts";

/** Adds what RPC still has to what this browser kept, keeps the result, and returns it. */
export async function syncRecords(rpc: Rpc, vault: string, token: string, keys: WalletKeys): Promise<PaymentRecord[]> {
  const label = `records:${vault}`;
  const kept = (await keepGet<PaymentRecord[]>(label, keys)) ?? [];
  const all = mergeRecords(kept, paymentRecords(await fetchSettlementEvents(rpc, vault, token), vault, token));
  if (all.length > kept.length) await keepPut(label, all, keys);
  return all;
}
