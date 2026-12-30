// The payments of a vault as records that outlive RPC's 7 days of events, and what a company auditor can
// say about a month from them. Records may come from a file: each is compared with the contract's items.
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { decryptForAuditor } from "./auditor.ts";
import { hex } from "./curve.ts";
import type { SavedEvent } from "./verify.ts";
import type { Item, Run } from "./vault.ts";

/** One payment: the vault's item_settled event and the token's transfer of the same transaction. Both are public. */
export interface PaymentRecord {
  settled: SavedEvent;
  transfer: SavedEvent;
}

interface Settled {
  period: number;
  agreementId: number;
  worker: string;
  cTransfer: string;
}

const decode = (b: string) => scValToNative(xdr.ScVal.fromXDR(b, "base64"));

function settledOf(e: SavedEvent, vault: string): Settled | null {
  if (e.contractId !== vault) return null;
  const t = e.topics.map(decode);
  if (t[0] !== "item_settled") return null;
  const d = decode(e.data) as { worker: string; c_transfer: Uint8Array };
  return { period: Number(t[1]), agreementId: Number(t[2]), worker: String(d.worker), cTransfer: hex(d.c_transfer) };
}

function recipientOf(e: SavedEvent, vault: string, token: string): string | null {
  if (e.contractId !== token) return null;
  const t = e.topics.map(decode);
  return t[0] === "transfer" && t[1] === vault ? String(t[2]) : null;
}

/** Pairs each settled item with its transfer. One transaction can pay several workers, in order. */
export function paymentRecords(events: SavedEvent[], vault: string, token: string): PaymentRecord[] {
  const used = new Set<SavedEvent>();
  const out: PaymentRecord[] = [];
  for (const settled of events) {
    const s = settledOf(settled, vault);
    if (!s) continue;
    const transfer = events.find((e) => !used.has(e) && e.txHash === settled.txHash && recipientOf(e, vault, token) === s.worker);
    if (!transfer) continue;
    used.add(transfer);
    out.push({ settled, transfer });
  }
  return out;
}

const keyOf = (e: SavedEvent) => JSON.stringify([e.txHash, e.contractId, e.topics, e.data]);

/** Both lists without repeats. */
export function mergeRecords(a: PaymentRecord[], b: PaymentRecord[]): PaymentRecord[] {
  const seen = new Map<string, PaymentRecord>();
  for (const r of [...a, ...b]) seen.set(keyOf(r.settled) + keyOf(r.transfer), r);
  return [...seen.values()];
}

/**
 * How a row's amount was checked. "chain": Stellar RPC still has the same events. "total": the events are
 * gone, but every payment of the month is here and they add up to the month's public total.
 * "unchecked": neither.
 */
export type AuditCheck = "chain" | "total" | "unchecked";

export interface AuditMonthRow {
  agreementId: number;
  worker: string;
  /** Null when no record that matches the contract can be read. */
  amount: bigint | null;
  txHash: string | null;
  check: AuditCheck | null;
}

export interface AuditMonth {
  period: number;
  /** One row for each payment the contract says it made. */
  rows: AuditMonthRow[];
  missing: number;
  /** The sum of the amounts read; the month's full total only when nothing is missing. */
  sum: bigint;
  /** Items of the month the contract has not paid. */
  unpaid: number;
}

/** What the company auditor key can read of one month. `saved` is untrusted; `live` comes from RPC. */
export function auditMonth(p: { vault: string; token: string; auditorSecret: bigint; run: Pick<Run, "period" | "total">; items: Item[]; saved: PaymentRecord[]; live: PaymentRecord[] }): AuditMonth {
  const period = Number(p.run.period);
  const total = BigInt(p.run.total);
  const paid = p.items.filter((i) => i.status === 1);
  const read = (r: PaymentRecord, item: Item): bigint | null => {
    try {
      const s = settledOf(r.settled, p.vault);
      if (!s || s.period !== period || s.agreementId !== item.agreement_id || s.worker !== item.worker) return null;
      // The contract keeps each payment's commitment: a record of another payment does not match it.
      if (!item.c_transfer || s.cTransfer !== hex(item.c_transfer)) return null;
      if (r.settled.txHash !== r.transfer.txHash || recipientOf(r.transfer, p.vault, p.token) !== item.worker) return null;
      const amount = decryptForAuditor([r.transfer], p.vault, p.token, p.auditorSecret)[0]?.amount;
      // A changed ciphertext decrypts to a random field element, far above the month's total.
      return amount !== undefined && amount > 0n && amount <= total ? amount : null;
    } catch {
      return null;
    }
  };
  const rows = paid.map((item): AuditMonthRow => {
    const base = { agreementId: item.agreement_id, worker: item.worker };
    for (const [list, check] of [[p.live, "chain"], [p.saved, "unchecked"]] as const) {
      for (const r of list) {
        const amount = read(r, item);
        if (amount !== null) return { ...base, amount, txHash: r.settled.txHash, check };
      }
    }
    return { ...base, amount: null, txHash: null, check: null };
  });
  const missing = rows.filter((r) => r.amount === null).length;
  const sum = rows.reduce((a, r) => a + (r.amount ?? 0n), 0n);
  if (!missing && paid.length === p.items.length && sum === total) for (const r of rows) if (r.check === "unchecked") r.check = "total";
  return { period, rows, missing, sum, unpaid: p.items.length - paid.length };
}
