// "Try to cheat": submit the saved underpayment from a new testnet account.
// The vault must reject it with error 20 (PaymentDoesNotMatchAgreement).
import { Contract, Keypair, xdr } from "@stellar/stellar-sdk";
import { TxFailed, keypairSigner, sc, unhex, type Rpc, type Signer } from "@payday/core";
import { CHEAT, DEPLOYMENT, FRIENDBOT_URL } from "../config.ts";

export type CheatStep = "account" | "pricing" | "submitting";

export interface CheatResult {
  rejected: boolean;
  contractError?: number;
  txHash?: string;
  resourceFee: bigint;
  scale: number;
}

/** Funds a new account from friendbot and waits until the RPC node sees it. */
export async function fundWithFriendbot(rpc: Rpc, address: string): Promise<void> {
  let last = "";
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const r = await fetch(`${FRIENDBOT_URL}?addr=${address}`);
      if (r.ok) return await rpc.waitForAccount(address);
      last = `HTTP ${r.status}`;
      if (r.status !== 429 && r.status < 500) break;
    } catch (e) {
      last = (e as Error).message;
    }
    await new Promise((res) => setTimeout(res, 1500 * 2 ** (attempt - 1)));
  }
  throw new Error(`friendbot could not fund a test account (${last}); testnet may be busy, try again in a minute`);
}

/** The resource fee of a small state write, priced now by simulation. */
export async function probeFee(rpc: Rpc, payer: string): Promise<bigint> {
  const op = new Contract(DEPLOYMENT.contracts.underlying).call("mint", sc.addr(payer), sc.i128(10n));
  return BigInt((await rpc.simulate(op, payer)).minResourceFee);
}

/** Sends the saved underpayment, signed by `signer` (a connected wallet) or by a new temporary account. */
export async function tryToCheat(rpc: Rpc, onStep: (s: CheatStep) => void, signer?: Signer): Promise<CheatResult> {
  onStep("account");
  let who: Signer;
  if (signer) {
    who = signer;
    if ((await rpc.xlmBalance(signer.publicKey)) === null) await fundWithFriendbot(rpc, signer.publicKey);
  } else {
    const visitor = Keypair.random(); // lives in this function only
    await fundWithFriendbot(rpc, visitor.publicKey());
    who = keypairSigner(visitor);
  }

  // Fees at click time: scale the saved resource fee by today's price of the probe.
  onStep("pricing");
  const now = await probeFee(rpc, who.publicKey);
  const then = BigInt(CHEAT.probe_fee_at_save ?? now.toString());
  const scale = Math.max(1, Number(now) / Number(then));
  const data = xdr.SorobanTransactionData.fromXDR(CHEAT.soroban_data_base64, "base64") as unknown as { resourceFee: bigint };
  const resourceFee = BigInt(Math.ceil(Number(BigInt(String(data.resourceFee))) * scale * 1.5));
  data.resourceFee = resourceFee;

  onStep("submitting");
  const op = new Contract(CHEAT.vault).call(
    "settle",
    sc.u32(CHEAT.period),
    sc.u32(CHEAT.agreement_id),
    sc.bytes(Uint8Array.from(atob(CHEAT.transfer_data_base64), (c) => c.charCodeAt(0))),
    sc.bytes(unhex(CHEAT.delta_hex)),
  );
  try {
    const sent = await rpc.sendPrepared(who, op, data as unknown as xdr.SorobanTransactionData, "try to cheat");
    return { rejected: false, txHash: sent.hash, resourceFee, scale };
  } catch (e) {
    if (e instanceof TxFailed && e.hash) return { rejected: true, contractError: e.contractError, txHash: e.hash, resourceFee, scale };
    throw e;
  }
}
