// Funding a vault from an EVM testnet over Circle CCTP V2 in the browser:
// the employer's EVM wallet approves and burns; any Stellar account (the
// page's fee account) delivers with Circle's forwarder and funds the run.
import { Contract, xdr } from "@stellar/stellar-sdk";
import { CCTP, DEPOSIT_FOR_BURN_WITH_HOOK_ABI, FUNDING_CHAINS, assertBurnPlan, fetchAttestation, fetchFeeBps, planBurn, type BurnPlan, type EvmChain, type Rpc } from "@payday/core";
import { getBook, updateBook } from "./book.ts";
import { logActivity } from "./activity.ts";
import type { Who } from "./engine.ts";

declare global {
  interface Window {
    ethereum?: { request(a: { method: string; params?: unknown[] }): Promise<unknown> };
  }
}

export const chainByDomain = (d: number) => FUNDING_CHAINS.find((c) => c.domain === d);

/** Quote for the screen: the amount to send, the fee, and how long it takes. */
export async function quote(chain: EvmChain, vault: string, netStroops: bigint, fast: boolean): Promise<BurnPlan & { secs?: number }> {
  const bps = fast ? await fetchFeeBps(chain.domain, true) : 0;
  const p = planBurn(chain, vault, netStroops, bps, fast);
  return { ...p, secs: fast ? chain.fastSecs : chain.standardSecs };
}

async function evm() {
  const v = await import("@payday/core/evm");
  if (!window.ethereum) throw new Error("No EVM wallet in this browser. Install one (for example MetaMask) to pay from another chain.");
  return v;
}

/**
 * Approves exactly `amount` and burns it with the forwarder hook. Returns the
 * burn transaction. Before the burn, the EVM account's nonce and the block
 * are kept, so a reload can tell whether a burn was sent (see findBurn):
 * nothing is ever burned twice.
 */
export async function burnFromEvm(chain: EvmChain, plan: BurnPlan, vault: string, netStroops: bigint, onStep: (s: string) => void): Promise<string> {
  const { createWalletClient, createPublicClient, custom, http, defineChain, erc20Abi, toHex } = await evm();
  const ch = defineChain({ id: chain.chainId, name: chain.name, nativeCurrency: { name: "native", symbol: "N", decimals: 18 }, rpcUrls: { default: { http: [chain.rpc] } } });
  const wallet = createWalletClient({ chain: ch, transport: custom(window.ethereum!) });
  const pub = createPublicClient({ chain: ch, transport: http(chain.rpc) });
  const [account] = await wallet.requestAddresses();
  onStep(`Switching your EVM wallet to ${chain.name}…`);
  await wallet.switchChain({ id: chain.chainId }).catch(async () => {
    await wallet.addChain({ chain: ch });
    await wallet.switchChain({ id: chain.chainId });
  });
  // Check again just before signing: the route, the fee and the recipients.
  const fresh = await quote(chain, vault, netStroops, plan.fast);
  if (fresh.fee > plan.maxFee) throw new Error("Circle's fee went up since the quote. Look at the new fee and try again.");
  assertBurnPlan(plan, vault);
  const bal = await pub.readContract({ address: chain.usdc, abi: erc20Abi, functionName: "balanceOf", args: [account!] });
  if (bal < plan.amount) throw new Error(`Your ${chain.name} account has less USDC than the amount to send.`);
  const allowance = await pub.readContract({ address: chain.usdc, abi: erc20Abi, functionName: "allowance", args: [account!, CCTP.tokenMessenger] });
  if (allowance < plan.amount) {
    onStep("Approve the exact amount in your EVM wallet…");
    const appr = await wallet.writeContract({ account: account!, chain: ch, address: chain.usdc, abi: erc20Abi, functionName: "approve", args: [CCTP.tokenMessenger, plan.amount] });
    await pub.waitForTransactionReceipt({ hash: appr });
  }
  const nonce = await pub.getTransactionCount({ address: account!, blockTag: "pending" });
  const fromBlock = Number(await pub.getBlockNumber());
  updateBook((b) => {
    b.funding = { source: chain.domain, fast: plan.fast, burning: { account: account!, nonce, fromBlock } };
  });
  onStep("Confirm the transfer in your EVM wallet…");
  const burn = await wallet.writeContract({
    account: account!,
    chain: ch,
    address: CCTP.tokenMessenger,
    abi: DEPOSIT_FOR_BURN_WITH_HOOK_ABI,
    functionName: "depositForBurnWithHook",
    args: [plan.amount, CCTP.stellarDomain, plan.mintRecipient, chain.usdc, plan.destinationCaller, plan.maxFee, plan.fast ? 1000 : 2000, toHex(plan.hookData)],
  });
  updateBook((b) => {
    b.funding = { ...b.funding!, burnTx: burn };
  });
  onStep(`Waiting for ${chain.name} to include the transfer…`);
  await pub.waitForTransactionReceipt({ hash: burn });
  return burn;
}

/**
 * After a reload during a burn: was it sent? The nonce says whether the
 * account sent anything after the approval; if it did, the burn is found in
 * TokenMessenger's logs by its depositor. Returns the burn hash, null if no
 * burn was sent (safe to send), or throws if the chain does not say yet.
 */
export async function findBurn(chain: EvmChain, burning: { account: string; nonce: number; fromBlock: number }): Promise<string | null> {
  const { createPublicClient, http, pad, toHex } = await import("@payday/core/evm");
  const pub = createPublicClient({ transport: http(chain.rpc) });
  const nonce = await pub.getTransactionCount({ address: burning.account as `0x${string}`, blockTag: "pending" });
  if (nonce <= burning.nonce) return null;
  const latest = Number(await pub.getBlockNumber());
  // Public RPCs limit log ranges (sepolia.base.org: 200 blocks).
  for (let from = burning.fromBlock; from <= latest && from < burning.fromBlock + 20_000; from += 200) {
    const logs = (await pub.request({ method: "eth_getLogs", params: [{ address: CCTP.tokenMessenger, fromBlock: toHex(from), toBlock: toHex(Math.min(from + 199, latest)), topics: [null, null, pad(burning.account.toLowerCase() as `0x${string}`)] }] } as never)) as { transactionHash: string }[];
    if (logs[0]) return logs[0].transactionHash;
  }
  throw new Error(`Your ${chain.name} account sent a transaction after the approval, but no transfer is visible yet. Try again in a minute.`);
}

/** Waits for Circle's attestation, then delivers with the forwarder. Any account may do this. */
export async function deliver(rpc: Rpc, fee: Who, onStep: (s: string) => void): Promise<string> {
  const f = getBook()!.funding!;
  const chain = chainByDomain(f.source as number)!;
  onStep(`Waiting for Circle to confirm the transfer from ${chain.name}…`);
  let a = await fetchAttestation(chain.domain, f.burnTx!);
  while (!a) {
    await new Promise((r) => setTimeout(r, 5000));
    a = await fetchAttestation(chain.domain, f.burnTx!);
  }
  onStep("Delivering to the vault on Stellar…");
  const op = new Contract(CCTP.forwarder).call("mint_and_forward", xdr.ScVal.scvBytes(Buffer.from(a.message.slice(2), "hex")), xdr.ScVal.scvBytes(Buffer.from(a.attestation.slice(2), "hex")));
  try {
    const sent = await rpc.send(fee.signer, op, "mint_and_forward");
    updateBook((b) => {
      b.funding = { ...b.funding!, mintTx: sent.hash };
    });
    logActivity(getBook()?.company?.vault, fee.address, `USDC arrived from ${chain.name}`, fee.label, sent.hash);
    return sent.hash;
  } catch (e) {
    // Delivered already (by anyone): Circle refuses a second delivery of the same message.
    if (/#6908|nonce/i.test(String((e as Error).message))) return "";
    throw e;
  }
}
