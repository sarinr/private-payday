// Prints what uploading the committed vault code would cost now, against the
// 2^32 − 1 stroop (429.5 XLM) per-transaction fee cap, and testnet's live
// Soroban state size against its target (rent rises steeply above it).
// Usage: pnpm exec tsx scripts/upload-price.ts
import { Keypair, Operation, rpc as rpcNs, xdr } from "@stellar/stellar-sdk";
import { Rpc } from "@payday/core";
import { NETWORK, committedWasm, friendbotFund } from "./lib/net.ts";

const r = await new Rpc(NETWORK.rpc).init();
const ids = xdr.ConfigSettingId as unknown as Record<string, unknown>;
const cfg = await r.server.getLedgerEntries(
  xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId: ids.configSettingLiveSorobanStateSizeWindow as never })),
  xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId: ids.configSettingContractLedgerCostV0 as never })),
);
const win = (cfg.entries[0]!.val as unknown as { configSetting?: unknown }).configSetting ?? cfg.entries[0]!.val;
const arr = (Array.isArray(win) ? win : Object.values(win as object).find(Array.isArray)) as bigint[];
const find = (o: unknown, key: string): unknown => {
  if (!o || typeof o !== "object") return undefined;
  if (key in (o as object)) return (o as Record<string, unknown>)[key];
  for (const v of Object.values(o as object)) {
    const f = find(v, key);
    if (f !== undefined) return f;
  }
  return undefined;
};
const target = Number(find(cfg.entries[1]!.val, "sorobanStateTargetSizeBytes") ?? 0);
const avg = arr.reduce((s, x) => s + Number(x), 0) / arr.length;
console.log(`state size: average ${(avg / 1e9).toFixed(4)} GB, latest ${(Number(arr.at(-1)) / 1e9).toFixed(4)} GB, target ${(target / 1e9).toFixed(4)} GB`);

const kp = Keypair.random();
await friendbotFund(kp.publicKey());
const w = committedWasm("payday_vault");
const sim = (await r.simulate(Operation.uploadContractWasm({ wasm: w.bytes }), kp.publicKey())) as rpcNs.Api.SimulateTransactionSuccessResponse;
const fee = Number(sim.minResourceFee);
const cap = 4_294_967_295 - 100;
console.log(`vault code ${w.bytes.length} bytes (${w.hash.slice(0, 12)}…): upload ${(fee / 1e7).toFixed(4)} XLM; cap 429.5 XLM → ${fee < cap ? "FITS" : "does not fit"}`);
process.exit(fee < cap ? 0 : 3);
