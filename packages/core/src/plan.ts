// Prepared payday (v0.2): the employer prepares every payment of a funded
// run, signs their hashes once, and anyone uploads, checks and, on payday,
// pays them. Also funding from the vault's balance, join requests and
// several offers at once.
import { xdr } from "@stellar/stellar-sdk";
import { pointBytes, toBytes32, type Point } from "./curve.ts";
import { sc } from "./chain.ts";
import { sealedTermsScVal } from "./vault.ts";
import { buildPayment, type Opening, type Payment, type Provers } from "./payment.ts";
import type { KeyPair } from "stellar-confidential-token-sdk";
import type { SealedTerms } from "./terms.ts";

/** One prepared payment, in plan order. */
export interface PlanPayment {
  agreementId: number;
  transferData: Uint8Array;
  delta: bigint;
  /** sha256(transfer_data || delta), what the employer signs. */
  hash: Uint8Array;
}

/** The hash the vault checks an upload against: sha256(transfer_data || be32(delta)). */
export async function planHash(transferData: Uint8Array, delta: bigint): Promise<Uint8Array> {
  const b = new Uint8Array(transferData.length + 32);
  b.set(transferData);
  b.set(toBytes32(delta), transferData.length);
  return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", b));
}

export interface PlanItem {
  agreementId: number;
  amount: bigint;
  rA: bigint;
  workerPvk: Point;
  auditorRecipient: Point;
}

/**
 * Builds the whole chain offline: payment i proves from the balance payment
 * i-1 leaves, starting at `state` (the vault's spendable opening). Each
 * payment has its own random sigma.
 */
export async function preparePlan(
  provers: Provers,
  p: { vaultKeys: KeyPair; state: Opening; auditorSender: Point; items: PlanItem[]; onProof?: (i: number) => void },
): Promise<{ payments: PlanPayment[]; end: Opening }> {
  let state = p.state;
  const payments: PlanPayment[] = [];
  for (const [i, it] of p.items.entries()) {
    const pay: Payment = await buildPayment(provers, {
      vaultKeys: p.vaultKeys,
      state,
      amount: it.amount,
      rA: it.rA,
      workerPvk: it.workerPvk,
      auditorRecipient: it.auditorRecipient,
      auditorSender: p.auditorSender,
    });
    payments.push({ agreementId: it.agreementId, transferData: pay.transferData, delta: pay.delta, hash: await planHash(pay.transferData, pay.delta) });
    state = pay.next;
    p.onProof?.(i);
  }
  return { payments, end: state };
}

/** A contracttype struct: a map with symbol keys in sorted order. */
export function structScVal(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  return xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k]! })),
  );
}

export function planUploadScVal(index: number, p: PlanPayment): xdr.ScVal {
  return structScVal({ index: sc.u32(index), transfer_data: sc.bytes(p.transferData), delta: sc.bytes(toBytes32(p.delta)) });
}

export function offerScVal(o: { worker: string; cAgreed: Point; sealed: SealedTerms; startPeriod: number }): xdr.ScVal {
  return structScVal({
    worker: sc.addr(o.worker),
    c_agreed: sc.bytes(pointBytes(o.cAgreed)),
    sealed: sealedTermsScVal(o.sealed),
    start_period: sc.u32(o.startPeriod),
  });
}

/** Upload batches that fit one transaction (132,096 bytes): 8 payments of about 15.4 KB. */
export function uploadBatches(n: number, per = 8): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < n; i += per) out.push(Array.from({ length: Math.min(per, n - i) }, (_, k) => i + k));
  return out;
}

/** The vault's Plan, as returned by `get_plan`. */
export interface Plan {
  period: number;
  ids: number[];
  hashes: Uint8Array[];
  uploaded: number;
  checked: number;
  paid: number;
  start: Uint8Array;
  next_spend: Uint8Array;
  pay_by: bigint;
  signed_at: bigint;
  armed_at: bigint;
}

export interface Commitment {
  total: bigint;
  r_sum: Uint8Array;
}
