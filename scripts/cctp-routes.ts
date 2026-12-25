// Read-only check of every funding route in packages/core/src/cctp.ts: no
// wallet, no cost. For each chain: chain id, code at both Circle contracts,
// local domain, USDC symbol and decimals, Stellar (domain 27) registered as a
// destination, Circle's fee quote, and a simulated depositForBurnWithHook
// (eth_call with a temporary USDC balance and allowance, where the RPC allows
// state overrides). Writes docs/cctp-routes.json.
// Usage: pnpm exec tsx scripts/cctp-routes.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { StrKey } from "@stellar/stellar-sdk";
import { createPublicClient, defineChain, encodeAbiParameters, erc20Abi, http, keccak256, toHex, type Address } from "@payday/core/evm";
import { CCTP, DEPOSIT_FOR_BURN_WITH_HOOK_ABI, EVM_CHAINS, contractBytes32, fetchFeeBps, forwarderHookData, grossForNet, maxFeeFor } from "@payday/core";
import { ROOT } from "./lib/net.ts";

const STELLAR_TOKEN_MESSENGER = "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP";
const stellarTm = `0x${Buffer.from(StrKey.decodeContract(STELLAR_TOKEN_MESSENGER)).toString("hex")}`;
const abi = [
  { type: "function", name: "localDomain", stateMutability: "view", inputs: [], outputs: [{ type: "uint32" }] },
  { type: "function", name: "remoteTokenMessengers", stateMutability: "view", inputs: [{ type: "uint32" }], outputs: [{ type: "bytes32" }] },
] as const;
const VAULT = "CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS"; // any C… address: the hook is only built, never sent
const FROM: Address = "0x00000000000000000000000000000000c0ffee00";
const mapSlot = (key: Address, slot: bigint) => keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [key, slot]));
const nestedSlot = (owner: Address, spender: Address, slot: bigint) =>
  keccak256(encodeAbiParameters([{ type: "address" }, { type: "bytes32" }], [spender, mapSlot(owner, slot)]));

type Row = Record<string, unknown>;
const rows: Row[] = [];
const timeout = <T>(p: Promise<T>, ms = 20_000) => Promise.race([p, new Promise<never>((_, r) => setTimeout(() => r(new Error(`timed out after ${ms / 1000} s`)), ms))]);

for (const c of EVM_CHAINS) {
  const row: Row = { chain: c.name, domain: c.domain };
  rows.push(row);
  if (!c.rpc) {
    row.result = "left out: no public RPC found";
    console.log(`${c.name}: ${row.result}`);
    continue;
  }
  try {
    const chain = defineChain({ id: c.chainId, name: c.name, nativeCurrency: { name: "native", symbol: "N", decimals: 18 }, rpcUrls: { default: { http: [c.rpc] } } });
    const pub = createPublicClient({ chain, transport: http(c.rpc, { timeout: 20_000, retryCount: 1 }) });
    const id = await timeout(pub.getChainId());
    row.chain_id = id;
    if (id !== c.chainId) throw new Error(`chain id ${id}, config says ${c.chainId}`);
    const [tmCode, mtCode] = await Promise.all([pub.getCode({ address: CCTP.tokenMessenger }), pub.getCode({ address: CCTP.messageTransmitter })]);
    row.token_messenger_code = tmCode && tmCode !== "0x" ? (tmCode.length - 2) / 2 : 0;
    row.message_transmitter_code = mtCode && mtCode !== "0x" ? (mtCode.length - 2) / 2 : 0;
    const domain = await pub.readContract({ address: CCTP.messageTransmitter, abi, functionName: "localDomain" });
    row.local_domain = domain;
    const [symbol, decimals] = await Promise.all([
      pub.readContract({ address: c.usdc, abi: erc20Abi, functionName: "symbol" }),
      pub.readContract({ address: c.usdc, abi: erc20Abi, functionName: "decimals" }),
    ]);
    row.usdc = `${symbol}, ${decimals} decimals`;
    const remote = await pub.readContract({ address: CCTP.tokenMessenger, abi, functionName: "remoteTokenMessengers", args: [CCTP.stellarDomain] });
    row.stellar_destination = remote.toLowerCase() === stellarTm.toLowerCase() ? "registered (Stellar TokenMessengerMinter)" : remote === `0x${"0".repeat(64)}` ? "NOT registered" : `other: ${remote}`;
    let bps: number | undefined;
    try {
      bps = await fetchFeeBps(c.domain, c.fast);
      row.fee_quote = c.fast ? `fast ${bps} bps` : `standard ${bps} bps`;
    } catch (e) {
      row.fee_quote = `error: ${(e as Error).message}`;
    }
    // Simulated burn of 1 USDC with a temporary balance and allowance (FiatToken: balances slot 9, allowances slot 10).
    const g = grossForNet(1_000_000n, c.fast ? (bps ?? 0) : 0);
    const amount = g.amount;
    const fwd = contractBytes32(CCTP.forwarder);
    const big = toHex(10n ** 12n, { size: 32 });
    try {
      await pub.simulateContract({
        account: FROM,
        address: CCTP.tokenMessenger,
        abi: DEPOSIT_FOR_BURN_WITH_HOOK_ABI,
        functionName: "depositForBurnWithHook",
        args: [amount, CCTP.stellarDomain, fwd, c.usdc, fwd, maxFeeFor(g.fee, c.fast), c.fast ? 1000 : 2000, toHex(forwarderHookData(VAULT))],
        stateOverride: [{ address: c.usdc, stateDiff: [{ slot: mapSlot(FROM, 9n), value: big }, { slot: nestedSlot(FROM, CCTP.tokenMessenger, 10n), value: big }] }],
      });
      row.burn_simulation = "succeeds";
    } catch (e) {
      const full = String((e as Error).message);
      const reason = /reason:\s*\n?\s*(.+)/.exec(full)?.[1] ?? "";
      const m = `${String((e as { shortMessage?: string }).shortMessage ?? full).split("\n")[0]!.slice(0, 100)} ${reason}`.trim();
      row.burn_simulation = /state ?override|not supported|unknown field|invalid.*params/i.test(m)
        ? `not simulated: RPC refuses state overrides (${m})`
        : /exceeds balance/.test(m)
          ? "not simulated: this USDC does not keep balances in the standard storage slot, so the temporary balance does not apply"
          : `reverts: ${m}`;
    }
    const ok = row.token_messenger_code && row.message_transmitter_code && domain === c.domain && decimals === 6 && /registered/.test(String(row.stellar_destination)) && !/NOT/.test(String(row.stellar_destination));
    row.result = ok ? "available" : "problem";
  } catch (e) {
    row.result = `left out: ${String((e as Error).message).split("\n")[0]!.slice(0, 160)}`;
  }
  console.log(`${c.name} (${c.domain}): ${row.result}; ${row.usdc ?? ""}; ${row.stellar_destination ?? ""}; ${row.fee_quote ?? ""}; burn ${row.burn_simulation ?? "-"}`);
}
writeFileSync(join(ROOT, "docs/cctp-routes.json"), JSON.stringify({ checked_at: new Date().toISOString(), forwarder: CCTP.forwarder, rows }, null, 1) + "\n");
const available = rows.filter((r) => r.result === "available").length;
console.log(`\n${available} of ${rows.length} routes available; wrote docs/cctp-routes.json`);
