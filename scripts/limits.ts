// Prints the network's per-transaction Soroban limits, read from its config
// setting ledger entries. Usage: pnpm exec tsx scripts/limits.ts [--json]
import { rpc, xdr } from "@stellar/stellar-sdk";

const RPC = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";

export async function fetchLimits(url = RPC): Promise<Record<string, number>> {
  const server = new rpc.Server(url);
  const ids = xdr.ConfigSettingId as unknown as Record<string, unknown>;
  const want = [
    "configSettingContractComputeV0",
    "configSettingContractLedgerCostV0",
    "configSettingContractLedgerCostExtV0",
    "configSettingContractEventsV0",
    "configSettingContractBandwidthV0",
  ].filter((k) => ids[k] !== undefined);
  const keys = want.map((k) => xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId: ids[k] as never })));
  const res = await server.getLedgerEntries(...keys);
  const out: Record<string, number> = {};
  const walk = (o: unknown, prefix = "") => {
    if (o === null || o === undefined) return;
    if (typeof o === "bigint" || typeof o === "number") out[prefix] = Number(o);
    else if (typeof o === "object" && !(o instanceof Uint8Array)) {
      for (const [k, v] of Object.entries(o as Record<string, unknown>)) if (k !== "type" && k !== "ext") walk(v, k);
    }
  };
  for (const e of res.entries) walk((e.val as unknown as { configSetting?: unknown }).configSetting ?? e.val);
  return out;
}

if (process.argv[1]?.endsWith("limits.ts")) {
  const l = await fetchLimits();
  const tx = Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith("tx")));
  console.log(process.argv.includes("--json") ? JSON.stringify(tx, null, 2) : tx);
}
