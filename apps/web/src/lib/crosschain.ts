// Funding a vault from an EVM testnet in the browser: the employer's EVM wallet approves and burns;
// the page's fee account delivers with Circle's forwarder and funds the run.
import { Contract, xdr } from "@stellar/stellar-sdk";
import { CCTP, DEPOSIT_FOR_BURN_WITH_HOOK_ABI, FUNDING_CHAINS, alreadyDelivered, assertBurnPlan, fetchFeeBps, planBurn, waitForAttestation, type BurnPlan, type EvmChain, type Rpc } from "@payday/core";
import { getBook, updateBook, type Book } from "./book.ts";
import { logActivity } from "./activity.ts";
import type { Who } from "./engine.ts";
import { WalletError } from "./wallet.ts";

declare global {
  interface Window {
    ethereum?: { request(a: { method: string; params?: unknown[] }): Promise<unknown> };
  }
}

type Transfer = NonNullable<Book["funding"]>;
export type Quote = BurnPlan & { secs?: number };

export const chainByDomain = (d: number) => FUNDING_CHAINS.find((c) => c.domain === d);

/** Quote for the screen: the amount to send, the fee, and how long it takes. */
export async function quote(chain: EvmChain, vault: string, netStroops: bigint, fast: boolean): Promise<Quote> {
  const bps = fast ? await fetchFeeBps(chain.domain, true) : 0;
  const p = planBurn(chain, vault, netStroops, bps, fast);
  return { ...p, secs: fast ? chain.fastSecs : chain.standardSecs };
}

export class FeeWentUp extends Error {
  constructor(readonly quote: Quote) {
    super("Circle's fee went up since the quote. Look at the new fee and try again.");
  }
}

/** A new quote, never dearer than the one the person saw. */
export async function quoteAsShown(shown: Pick<BurnPlan, "fee">, chain: EvmChain, vault: string, netStroops: bigint, fast: boolean): Promise<Quote> {
  const q = await quote(chain, vault, netStroops, fast);
  if (q.fee > shown.fee) throw new FeeWentUp(q);
  return q;
}

async function evm() {
  const v = await import("@payday/core/evm");
  if (!window.ethereum) throw new Error("No EVM wallet in this browser. Install one (for example MetaMask) to pay from another chain.");
  return v;
}

/** Forgets the burn of a transfer: only when it is certain that none went through. */
const forgetBurn = () =>
  updateBook((b) => {
    if (b.funding) b.funding = { source: b.funding.source, fast: b.funding.fast, month: b.funding.month };
  });
const setTransfer = (t: Partial<Transfer>) => updateBook((b) => (b.funding = { ...b.funding!, ...t }));

/**
 * Approves exactly `amount` and burns it with the forwarder hook. Before the burn, the EVM account's nonce,
 * the block, the amount and the month are kept, so a reload can tell whether a burn was sent (see findBurn):
 * nothing is ever burned twice.
 */
export async function burnFromEvm(chain: EvmChain, plan: BurnPlan, vault: string, netStroops: bigint, month: number, onStep: (s: string) => void): Promise<void> {
  const { createWalletClient, createPublicClient, custom, http, defineChain, erc20Abi, isRejection, toHex } = await evm();
  const asked = async <T,>(p: Promise<T>): Promise<T> => {
    try {
      return await p;
    } catch (e) {
      if (isRejection(e)) throw new WalletError("You declined. Nothing was sent.", "rejected");
      throw e;
    }
  };
  const ch = defineChain({ id: chain.chainId, name: chain.name, nativeCurrency: { name: "native", symbol: "N", decimals: 18 }, rpcUrls: { default: { http: [chain.rpc] } } });
  const wallet = createWalletClient({ chain: ch, transport: custom(window.ethereum!) });
  const pub = createPublicClient({ chain: ch, transport: http(chain.rpc) });
  const [account] = await asked(wallet.requestAddresses());
  onStep(`Switching your EVM wallet to ${chain.name}…`);
  await asked(wallet.switchChain({ id: chain.chainId }).catch(async (e) => {
    if (isRejection(e)) throw e;
    await wallet.addChain({ chain: ch });
    await wallet.switchChain({ id: chain.chainId });
  }));
  assertBurnPlan(plan, vault);
  const bal = await pub.readContract({ address: chain.usdc, abi: erc20Abi, functionName: "balanceOf", args: [account!] });
  if (bal < plan.amount) throw new Error(`Your ${chain.name} account has less USDC than the amount to send.`);
  const allowance = await pub.readContract({ address: chain.usdc, abi: erc20Abi, functionName: "allowance", args: [account!, CCTP.tokenMessenger] });
  if (allowance < plan.amount) {
    onStep("Approve the exact amount in your EVM wallet…");
    const appr = await asked(wallet.writeContract({ account: account!, chain: ch, address: chain.usdc, abi: erc20Abi, functionName: "approve", args: [CCTP.tokenMessenger, plan.amount] }));
    if ((await pub.waitForTransactionReceipt({ hash: appr })).status !== "success") throw new Error(`the approval was reverted on ${chain.name}`);
  }
  // Checked again just before the burn: the approval can take a while.
  await quoteAsShown(plan, chain, vault, netStroops, plan.fast);
  const nonce = await pub.getTransactionCount({ address: account!, blockTag: "pending" });
  const fromBlock = Number(await pub.getBlockNumber());
  updateBook((b) => {
    b.funding = { source: chain.domain, fast: plan.fast, month, burning: { account: account!, nonce, fromBlock, amount: plan.amount.toString() } };
  });
  onStep("Confirm the transfer in your EVM wallet…");
  let burnTx: string;
  try {
    burnTx = await wallet.writeContract({
      account: account!,
      chain: ch,
      address: CCTP.tokenMessenger,
      abi: DEPOSIT_FOR_BURN_WITH_HOOK_ABI,
      functionName: "depositForBurnWithHook",
      args: [plan.amount, CCTP.stellarDomain, plan.mintRecipient, chain.usdc, plan.destinationCaller, plan.maxFee, plan.fast ? 1000 : 2000, toHex(plan.hookData)],
    });
  } catch (e) {
    if (!isRejection(e)) throw e;
    forgetBurn();
    throw new WalletError("You declined. Nothing was sent.", "rejected");
  }
  setTransfer({ burnTx });
}

/**
 * Waits until the saved burn is included and checks it, once. A reverted burn moved nothing: it is forgotten,
 * and the person can send a new one. Any other doubt leaves it as it is.
 */
export async function confirmBurn(chain: EvmChain, vault: string, onStep: (s: string) => void): Promise<void> {
  const f = getBook()!.funding!;
  if (f.burned || f.mintTx) return;
  const { createPublicClient, http, isOurBurn } = await import("@payday/core/evm");
  const pub = createPublicClient({ transport: http(chain.rpc) });
  onStep(`Waiting for ${chain.name} to include the transfer…`);
  const r = await pub.waitForTransactionReceipt({ hash: f.burnTx as `0x${string}` });
  if (r.status !== "success") {
    forgetBurn();
    throw new Error(`the transfer was reverted on ${chain.name}`);
  }
  // A wallet can replace a transaction with another one (speed up, cancel): the receipt is then the other's.
  const b = f.burning;
  if (r.transactionHash.toLowerCase() !== f.burnTx!.toLowerCase() && !r.logs.some((l) => isOurBurn(l, { usdc: chain.usdc, account: b?.account ?? r.from, vault, amount: b?.amount ? BigInt(b.amount) : undefined }))) {
    forgetBurn();
    throw new Error(`the transfer was cancelled on ${chain.name}`);
  }
  setTransfer({ burnTx: r.transactionHash, burned: true });
}

/**
 * After a reload during a burn: was it sent? The nonce says whether the
 * account sent anything after the approval; if it did, the burn is found in
 * TokenMessenger's logs: the account's burn to this vault, whatever else it sent. Returns the burn hash, null
 * if no burn was sent (safe to send), or throws if the chain does not say yet.
 */
export async function findBurn(chain: EvmChain, burning: NonNullable<Transfer["burning"]>, vault: string): Promise<string | null> {
  const { createPublicClient, http, isOurBurn, pad, toHex } = await import("@payday/core/evm");
  const pub = createPublicClient({ transport: http(chain.rpc) });
  const nonce = await pub.getTransactionCount({ address: burning.account as `0x${string}`, blockTag: "pending" });
  if (nonce <= burning.nonce) return null;
  const want = { usdc: chain.usdc, account: burning.account, vault, amount: burning.amount ? BigInt(burning.amount) : undefined };
  const latest = Number(await pub.getBlockNumber());
  // Public RPCs limit log ranges (sepolia.base.org: 200 blocks).
  for (let from = burning.fromBlock; from <= latest && from < burning.fromBlock + 20_000; from += 200) {
    const logs = (await pub.request({ method: "eth_getLogs", params: [{ address: CCTP.tokenMessenger, fromBlock: toHex(from), toBlock: toHex(Math.min(from + 199, latest)), topics: [null, null, pad(burning.account.toLowerCase() as `0x${string}`)] }] } as never)) as { transactionHash: string; address: string; topics: string[]; data: string }[];
    const hit = logs.find((l) => isOurBurn(l, want));
    if (hit) return hit.transactionHash;
  }
  throw new Error(`Your ${chain.name} account sent a transaction after the approval, but no transfer is visible yet. Try again in a minute.`);
}

/** Waits for Circle's attestation, then delivers with the forwarder. Any account may do this. */
export async function deliver(rpc: Rpc, fee: Who, onStep: (s: string) => void, wait?: { maxSecs: number; everyMs: number }): Promise<string> {
  const f = getBook()!.funding!;
  const chain = chainByDomain(f.source as number)!;
  onStep(`Waiting for Circle to confirm the transfer from ${chain.name}…`);
  const a = await waitForAttestation(chain, f.burnTx!, f.fast ?? chain.fast, wait);
  onStep("Delivering to the vault on Stellar…");
  const op = new Contract(CCTP.forwarder).call("mint_and_forward", xdr.ScVal.scvBytes(Buffer.from(a.message.slice(2), "hex")), xdr.ScVal.scvBytes(Buffer.from(a.attestation.slice(2), "hex")));
  try {
    const sent = await rpc.send(fee.signer, op, "mint_and_forward");
    setTransfer({ mintTx: sent.hash });
    logActivity(getBook()?.company?.vault, fee.address, `USDC arrived from ${chain.name}`, fee.label, sent.hash);
    return sent.hash;
  } catch (e) {
    // Delivered already (by anyone).
    if (alreadyDelivered(e)) return "";
    throw e;
  }
}
