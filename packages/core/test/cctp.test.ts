// Funding routes: one table, the same checks for every row.
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { CCTP, EVM_CHAINS, FUNDING_CHAINS, assertBurnPlan, contractBytes32, forwarderHookData, grossForNet, maxFeeFor, parseForwarderHook, planBurn, stroopsToUsdc6 } from "../src/index.ts";
import { check, throws } from "./harness.ts";

const vault = StrKey.encodeContract(Keypair.random().rawPublicKey());
const fwd = contractBytes32(CCTP.forwarder);

check("forwarder bytes32 is 32 bytes", fwd.length === 66);
const hook = forwarderHookData(vault);
check("hook: 24 zero bytes, version 0, length 56, then the strkey", hook.length === 88 && hook.slice(0, 28).every((b) => b === 0) && hook[31] === 56 && new TextDecoder().decode(hook.slice(32)) === vault);
check("hook round-trips", parseForwarderHook(hook) === vault);
check("hook refuses a G… account and a typo", throws(() => forwarderHookData(Keypair.random().publicKey())) && throws(() => forwarderHookData(vault.slice(0, -1) + (vault.endsWith("A") ? "B" : "A"))));
check("hook parse refuses a bad layout", parseForwarderHook(new Uint8Array(10)) === null && parseForwarderHook(Uint8Array.from([1, ...hook.slice(1)])) === null);

// Amounts: measured on Base Sepolia, 2,500,000 net at 1.3 bps -> 2,500,326 sent, fee 325.
const g = grossForNet(2_500_000n, 1.3);
check("gross-up matches the measured Base Sepolia transfer (2,500,326, fee 326 max)", g.amount === 2_500_326n && g.amount - g.fee >= 2_500_000n);
check("standard: no fee, exact", grossForNet(1_000_000n, 0).amount === 1_000_000n && grossForNet(1_000_000n, 0).fee === 0n);
for (const [net, bps] of [[1n, 1.3], [999_999n, 1.3], [10_150_000_000n, 1.3], [7n, 14], [123_456_789n, 0.5]] as const) {
  const r = grossForNet(net, bps);
  const fee = (r.amount * BigInt(Math.round(bps * 100)) + 999_999n) / 1_000_000n;
  check(`gross-up ${net} at ${bps} bps: at least the total arrives, at most 1 unit over`, r.amount - fee >= net && r.amount - fee - net <= 1n);
}
check("7-decimal totals round up to whole 6-decimal units", stroopsToUsdc6(101_500_000_000n) === 10_150_000_000n && stroopsToUsdc6(11n) === 2n && stroopsToUsdc6(10n) === 1n);
check("maxFee: twice the quote, at least 1, 0 for standard", maxFeeFor(325n, true) === 650n && maxFeeFor(0n, true) === 1n && maxFeeFor(325n, false) === 0n);

const domains = new Set<number>();
for (const c of EVM_CHAINS) {
  domains.add(c.domain);
  check(`${c.name}: USDC address is 20 bytes`, /^0x[0-9a-fA-F]{40}$/.test(c.usdc));
  const fast = c.fast;
  const p = planBurn(c, vault, 10_150_0000000n, 1.3, fast);
  check(`${c.name}: mintRecipient and destinationCaller are the forwarder, hook names the vault`, p.mintRecipient === fwd && p.destinationCaller === fwd && parseForwarderHook(p.hookData) === vault);
  check(`${c.name}: amount covers the total (${fast ? "fast" : "standard"})`, p.amount - p.fee >= 10_150_000_000n && (fast || p.fee === 0n));
  check(`${c.name}: a plan for another vault fails the last check`, throws(() => assertBurnPlan(p, StrKey.encodeContract(Keypair.random().rawPublicKey()))));
  if (!c.fast) check(`${c.name}: fast refused where unsupported`, throws(() => planBurn(c, vault, 1n, 1.3, true)));
  if (c.fastOnly) check(`${c.name}: standard refused (fast only)`, throws(() => planBurn(c, vault, 1n, 1.3, false)));
}
check("distinct domains, no Stellar; 23 routes offered (EDGE and Injective left out)", domains.size === EVM_CHAINS.length && !domains.has(27) && FUNDING_CHAINS.length === 23 && !FUNDING_CHAINS.some((c) => c.domain === 28 || c.domain === 29));
check("a tampered recipient fails the last check", (() => {
  const p = planBurn(EVM_CHAINS[4]!, vault, 1n, 1.3, true);
  return throws(() => assertBurnPlan({ ...p, mintRecipient: `0x${"11".repeat(32)}` }, vault)) && throws(() => assertBurnPlan({ ...p, destinationCaller: `0x${"00".repeat(32)}` }, vault));
})());
