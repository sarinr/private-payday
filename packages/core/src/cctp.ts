// Funding from EVM testnets over Circle CCTP V2. Addresses, domains and the Stellar forwarder's hook
// format: developers.circle.com/cctp (testnet).
import { StrKey } from "@stellar/stellar-sdk";

export const CCTP = {
  tokenMessenger: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
  messageTransmitter: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
  iris: "https://iris-api-sandbox.circle.com",
  stellarDomain: 27,
  /** Circle's CctpForwarder on Stellar testnet: mintRecipient and destinationCaller. */
  forwarder: "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ",
  /** The Stellar Asset Contract of Circle testnet USDC, what the forwarder delivers. */
  stellarUsdc: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
} as const;

export interface EvmChain {
  name: string;
  domain: number;
  chainId: number;
  rpc: string;
  usdc: `0x${string}`;
  explorer: string;
  /** Fast Transfer (finality threshold 1000) is supported from this chain. */
  fast: boolean;
  /** Offer only fast transfers (standard is too slow to wait for in a page). */
  fastOnly?: boolean;
  /** Why the route is left out of the app, if it is: see docs/cctp-routes.json. */
  unavailable?: string;
  /** Seconds a transfer usually takes, for the screen; measured only for Base Sepolia. */
  fastSecs?: number;
  standardSecs?: number;
}

// Chain ids and RPC URLs are confirmed by scripts/cctp-routes.ts against each RPC.
export const EVM_CHAINS: EvmChain[] = [
  { name: "Ethereum Sepolia", domain: 0, chainId: 11155111, rpc: "https://ethereum-sepolia-rpc.publicnode.com", usdc: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", explorer: "https://sepolia.etherscan.io", fast: true },
  { name: "Avalanche Fuji", domain: 1, chainId: 43113, rpc: "https://api.avax-test.network/ext/bc/C/rpc", usdc: "0x5425890298aed601595a70AB815c96711a31Bc65", explorer: "https://testnet.snowtrace.io", fast: false },
  { name: "OP Sepolia", domain: 2, chainId: 11155420, rpc: "https://sepolia.optimism.io", usdc: "0x5fd84259d66Cd46123540766Be93DFE6D43130D7", explorer: "https://sepolia-optimism.etherscan.io", fast: true },
  { name: "Arbitrum Sepolia", domain: 3, chainId: 421614, rpc: "https://sepolia-rollup.arbitrum.io/rpc", usdc: "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d", explorer: "https://sepolia.arbiscan.io", fast: true },
  { name: "Base Sepolia", domain: 6, chainId: 84532, rpc: "https://sepolia.base.org", usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", explorer: "https://sepolia.basescan.org", fast: true, fastSecs: 12, standardSecs: 1257 },
  { name: "Polygon Amoy", domain: 7, chainId: 80002, rpc: "https://polygon-amoy-bor-rpc.publicnode.com", usdc: "0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582", explorer: "https://amoy.polygonscan.com", fast: false },
  { name: "Unichain Sepolia", domain: 10, chainId: 1301, rpc: "https://sepolia.unichain.org", usdc: "0x31d0220469e10c4E71834a79b1f276d740d3768F", explorer: "https://sepolia.uniscan.xyz", fast: true },
  { name: "Linea Sepolia", domain: 11, chainId: 59141, rpc: "https://rpc.sepolia.linea.build", usdc: "0xFEce4462D57bD51A6A552365A011b95f0E16d9B7", explorer: "https://sepolia.lineascan.build", fast: true, fastOnly: true },
  { name: "Codex Testnet", domain: 12, chainId: 812242, rpc: "https://rpc.codex-stg.xyz", usdc: "0x6d7f141b6819C2c9CC2f818e6ad549E7Ca090F8f", explorer: "https://explorer.codex-stg.xyz", fast: true },
  { name: "Sonic Testnet", domain: 13, chainId: 14601, rpc: "https://rpc.testnet.soniclabs.com", usdc: "0x0BA304580ee7c9a980CF72e55f5Ed2E9fd30Bc51", explorer: "https://testnet.sonicscan.org", fast: false },
  { name: "World Chain Sepolia", domain: 14, chainId: 4801, rpc: "https://worldchain-sepolia.g.alchemy.com/public", usdc: "0x66145f38cBAC35Ca6F1Dfb4914dF98F1614aeA88", explorer: "https://sepolia.worldscan.org", fast: true },
  { name: "Monad Testnet", domain: 15, chainId: 10143, rpc: "https://testnet-rpc.monad.xyz", usdc: "0x534b2f3A21130d7a60830c2Df862319e593943A3", explorer: "https://testnet.monadexplorer.com", fast: false },
  { name: "Sei Testnet", domain: 16, chainId: 1328, rpc: "https://evm-rpc-testnet.sei-apis.com", usdc: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED", explorer: "https://seitrace.com/?chain=atlantic-2", fast: false },
  { name: "XDC Apothem", domain: 18, chainId: 51, rpc: "https://erpc.apothem.network", usdc: "0xb5AB69F7bBada22B28e79C8FFAECe55eF1c771D4", explorer: "https://testnet.xdcscan.com", fast: false },
  { name: "HyperEVM Testnet", domain: 19, chainId: 998, rpc: "https://rpc.hyperliquid-testnet.xyz/evm", usdc: "0x2B3370eE501B4a559b57D449569354196457D8Ab", explorer: "https://testnet.purrsec.com", fast: false },
  { name: "Ink Sepolia", domain: 21, chainId: 763373, rpc: "https://rpc-gel-sepolia.inkonchain.com", usdc: "0xFabab97dCE620294D2B0b0e46C68964e326300Ac", explorer: "https://explorer-sepolia.inkonchain.com", fast: true },
  { name: "Plume Testnet", domain: 22, chainId: 98867, rpc: "https://testnet-rpc.plume.org", usdc: "0xcB5f30e335672893c7eb944B374c196392C19D18", explorer: "https://testnet-explorer.plume.org", fast: true },
  { name: "Arc Testnet", domain: 26, chainId: 5042002, rpc: "https://rpc.testnet.arc.io", usdc: "0x3600000000000000000000000000000000000000", explorer: "https://testnet.arcscan.app", fast: false },
  { name: "EDGE Testnet", domain: 28, chainId: 0, rpc: "", usdc: "0x2d9F7CAD728051AA35Ecdc472a14cf8cDF5CFD6B", explorer: "", fast: true, unavailable: "no public RPC found" },
  { name: "Injective EVM Testnet", domain: 29, chainId: 1439, rpc: "https://k8s.testnet.json-rpc.injective.network", usdc: "0x0C382e685bbeeFE5d3d9C29e29E341fEE8E84C5d", explorer: "https://testnet.blockscout.injective.network", fast: false, unavailable: "its public RPC answered \"no healthy upstream\" on 25 Dec 2026" },
  { name: "Morph Hoodi", domain: 30, chainId: 2910, rpc: "https://rpc-hoodi.morphl2.io", usdc: "0x7433b41C6c5e1d58D4Da99483609520255ab661B", explorer: "https://explorer-hoodi.morphl2.io", fast: true },
  { name: "Pharos Testnet", domain: 31, chainId: 688689, rpc: "https://atlantic.dplabs-internal.com", usdc: "0xcfC8330f4BCAB529c625D12781b1C19466A9Fc8B", explorer: "https://testnet.pharosscan.xyz", fast: false },
  { name: "Cronos Testnet", domain: 32, chainId: 338, rpc: "https://evm-t3.cronos.org", usdc: "0xEb33dc5fac03833e132593659e1dE7256aB59794", explorer: "https://explorer.cronos.org/testnet", fast: false },
  { name: "Plasma Testnet", domain: 33, chainId: 9746, rpc: "https://testnet-rpc.plasma.to", usdc: "0xE67Fb267022cBA8064Dd388CC2FED724F3120D9D", explorer: "https://testnet.plasmascan.to", fast: false },
  { name: "X Layer Testnet", domain: 37, chainId: 1952, rpc: "https://testrpc.xlayer.tech", usdc: "0xDec90b78111Ba2fc6FC6d84d8B9ec159A2d4b9B3", explorer: "https://www.okx.com/web3/explorer/xlayer-test", fast: true },
];

/** Routes offered in the app: checked on chain by scripts/cctp-routes.ts. */
export const FUNDING_CHAINS = EVM_CHAINS.filter((c) => !c.unavailable);

export const FAST = 1000;
export const STANDARD = 2000;

/** Circle's hook for the Stellar forwarder: 24 zero bytes, uint32 version 0, uint32 length, the strkey as UTF-8. */
export function forwarderHookData(forwardRecipient: string): Uint8Array {
  if (!StrKey.isValidContract(forwardRecipient)) throw new Error("the forward recipient must be a C… contract address (the vault)");
  const r = new TextEncoder().encode(forwardRecipient);
  const h = new Uint8Array(32 + r.length);
  const dv = new DataView(h.buffer);
  dv.setUint32(24, 0);
  dv.setUint32(28, r.length);
  h.set(r, 32);
  return h;
}

/** Reads the forward recipient back out of hook data; null if the layout is wrong. */
export function parseForwarderHook(h: Uint8Array): string | null {
  if (h.length < 32 || h.slice(0, 24).some((b) => b !== 0)) return null;
  const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
  if (dv.getUint32(24) !== 0) return null;
  const len = dv.getUint32(28);
  if (h.length !== 32 + len) return null;
  return new TextDecoder().decode(h.slice(32, 32 + len));
}

/** A Stellar contract address as the bytes32 CCTP uses for mintRecipient and destinationCaller. */
export function contractBytes32(c: string): `0x${string}` {
  return `0x${Buffer.from(StrKey.decodeContract(c)).toString("hex")}`;
}

/** Stellar amounts have 7 decimals, CCTP amounts 6. Rounds up, so at least `stroops` arrives. */
export function stroopsToUsdc6(stroops: bigint): bigint {
  return (stroops + 9n) / 10n;
}

const validBps = (bps: unknown): bps is number => typeof bps === "number" && bps >= 0 && bps < 10_000;

/**
 * The amount to burn (6 decimals) so that at least `net` (6 decimals) arrives
 * after a fast fee of `bps` basis points, which Circle rounds up per transfer.
 * Standard transfers have no fee: `bps` = 0.
 */
export function grossForNet(net: bigint, bps: number): { amount: bigint; fee: bigint } {
  if (!validBps(bps)) throw new Error("Circle's fee is not a valid rate");
  const k = BigInt(Math.round(bps * 100)); // fee = ceil(amount * k / 1e6)
  const feeOf = (a: bigint) => (a * k + 999_999n) / 1_000_000n;
  let amount = k === 0n ? net : (net * 1_000_000n + (1_000_000n - k) - 1n) / (1_000_000n - k);
  while (amount - feeOf(amount) < net) amount++;
  return { amount, fee: feeOf(amount) };
}

/** maxFee for depositForBurnWithHook: twice the quoted fee, at least 1 unit, always below the amount; 0 for standard. */
export function maxFeeFor(quotedFee: bigint, fast: boolean, amount?: bigint): bigint {
  if (!fast) return 0n;
  const max = quotedFee * 2n > 0n ? quotedFee * 2n : 1n;
  return amount !== undefined && max >= amount ? amount - 1n : max;
}

export interface BurnPlan {
  chain: EvmChain;
  fast: boolean;
  amount: bigint;
  fee: bigint;
  maxFee: bigint;
  mintRecipient: `0x${string}`;
  destinationCaller: `0x${string}`;
  hookData: Uint8Array;
  vault: string;
}

/** Everything the burn call needs, checked: recipients are the forwarder, the hook names the vault. */
export function planBurn(chain: EvmChain, vault: string, netStroops: bigint, bps: number, fast: boolean): BurnPlan {
  if (chain.fastOnly && !fast) throw new Error(`${chain.name}: only fast transfers are offered`);
  if (fast && !chain.fast) throw new Error(`${chain.name}: fast transfer is not supported from this chain`);
  const { amount, fee } = grossForNet(stroopsToUsdc6(netStroops), fast ? bps : 0);
  const fwd = contractBytes32(CCTP.forwarder);
  const plan: BurnPlan = { chain, fast, amount, fee, maxFee: maxFeeFor(fee, fast, amount), mintRecipient: fwd, destinationCaller: fwd, hookData: forwarderHookData(vault), vault };
  assertBurnPlan(plan, vault);
  return plan;
}

/** The last check before asking for a signature. Throws if anything would send the money elsewhere. */
export function assertBurnPlan(p: BurnPlan, vault: string): void {
  const fwd = contractBytes32(CCTP.forwarder);
  if (p.mintRecipient !== fwd) throw new Error("mintRecipient is not Circle's Stellar forwarder");
  if (p.destinationCaller !== fwd) throw new Error("destinationCaller is not Circle's Stellar forwarder");
  if (parseForwarderHook(p.hookData) !== vault) throw new Error("the hook data does not name this vault");
  if (p.amount <= 0n) throw new Error("nothing to send");
  if (p.maxFee < 0n || p.maxFee >= p.amount || p.fee > p.maxFee) throw new Error("the transfer fee is not below the amount");
}

/** depositForBurnWithHook(amount, destinationDomain, mintRecipient, burnToken, destinationCaller, maxFee, minFinalityThreshold, hookData). */
export const DEPOSIT_FOR_BURN_WITH_HOOK_ABI = [
  {
    type: "function",
    name: "depositForBurnWithHook",
    stateMutability: "nonpayable",
    inputs: [
      { name: "amount", type: "uint256" },
      { name: "destinationDomain", type: "uint32" },
      { name: "mintRecipient", type: "bytes32" },
      { name: "burnToken", type: "address" },
      { name: "destinationCaller", type: "bytes32" },
      { name: "maxFee", type: "uint256" },
      { name: "minFinalityThreshold", type: "uint32" },
      { name: "hookData", type: "bytes" },
    ],
    outputs: [],
  },
] as const;

/** Circle's fast-transfer fee in basis points for a route, from the fee API. */
export async function fetchFeeBps(sourceDomain: number, fast: boolean): Promise<number> {
  const r = await fetch(`${CCTP.iris}/v2/burn/USDC/fees/${sourceDomain}/${CCTP.stellarDomain}`);
  if (!r.ok) throw new Error(`Circle fee API: HTTP ${r.status}`);
  const rows = (await r.json()) as { finalityThreshold: number; minimumFee: number }[];
  const row = rows.find((x) => x.finalityThreshold === (fast ? FAST : STANDARD));
  if (!row) throw new Error("Circle fee API: no fee for this route");
  if (!validBps(row.minimumFee)) throw new Error("Circle fee API: the fee is not a valid rate");
  return row.minimumFee;
}

export interface Attestation {
  status: string;
  message: string;
  attestation: string;
  feeExecuted?: string;
  amount?: string;
}

const isHex = (x: unknown) => typeof x === "string" && /^0x(?:[0-9a-fA-F]{2})+$/.test(x);
class BadAttestation extends Error {}

/** Circle's attestation for a burn, or null while it is pending. */
export async function fetchAttestation(sourceDomain: number, burnTx: string): Promise<Attestation | null> {
  const r = await fetch(`${CCTP.iris}/v2/messages/${sourceDomain}?transactionHash=${burnTx}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Circle attestation API: HTTP ${r.status}`);
  const m = ((await r.json()) as { messages?: Record<string, any>[] }).messages?.[0];
  if (!m || m.status !== "complete" || !m.attestation || m.attestation === "PENDING") return null;
  if (!isHex(m.message) || !isHex(m.attestation)) throw new BadAttestation("Circle attestation API: the answer is not a signed message");
  const body = m.decodedMessage?.decodedMessageBody ?? {};
  return { status: m.status, message: m.message, attestation: m.attestation, feeExecuted: body.feeExecuted, amount: body.amount };
}

/** The burn went through, but Circle did not confirm it in the time it usually takes. The money is not lost. */
export class StillOnItsWay extends Error {
  constructor(readonly chain: string) {
    super(`the USDC left ${chain} and is on its way: Circle has not confirmed it yet`);
  }
}

/** How long to wait for Circle before saying so: well above what the route usually takes. */
export const patienceSecs = (chain: Pick<EvmChain, "standardSecs">, fast: boolean): number => (fast ? 600 : Math.max(3600, 2 * (chain.standardSecs ?? 0)));

/** Asks Circle until it attests the burn. A failed request is asked again; after `maxSecs` it throws StillOnItsWay. */
export async function waitForAttestation(chain: EvmChain, burnTx: string, fast: boolean, wait = { maxSecs: patienceSecs(chain, fast), everyMs: 5000 }): Promise<Attestation> {
  const end = Date.now() + wait.maxSecs * 1000;
  for (;;) {
    try {
      const a = await fetchAttestation(chain.domain, burnTx);
      if (a) return a;
    } catch (e) {
      if (e instanceof BadAttestation) throw e;
    }
    if (Date.now() >= end) throw new StillOnItsWay(chain.name);
    await new Promise((r) => setTimeout(r, wait.everyMs));
  }
}

/** Circle refuses a second delivery of the same message with this error only (NonceAlreadyUsed). */
export const alreadyDelivered = (e: unknown): boolean => /Error\(Contract, #6908\)/.test(String((e as Error)?.message ?? e));
