// Wallet-side reading of token events: a worker's incoming payments, and an
// employer's vault balance after a reload. RPC keeps events for about 7 days,
// so apps also offer a wallet backup file (see `WalletBackup`).
import {
  DOMAIN,
  decryptWithDomain,
  deriveSpendR,
  deriveTransferBlind,
  ecdh,
  pointFromBytes,
} from "stellar-confidential-token-sdk";
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { addModQ, commit, fromBytes, type Point } from "./curve.ts";
import type { Opening } from "./payment.ts";
import type { SavedEvent } from "./verify.ts";

const decode = (b64: string) => scValToNative(xdr.ScVal.fromXDR(b64, "base64"));

export interface IncomingPayment {
  txHash: string;
  ledger: number;
  from: string;
  amount: bigint;
  rTransfer: bigint;
}

/** Confidential transfers received by `account`, decrypted with its viewing secret. */
export function incomingPayments(events: SavedEvent[], token: string, account: string, vk: bigint): IncomingPayment[] {
  const out: IncomingPayment[] = [];
  for (const e of events) {
    if (e.contractId !== token) continue;
    const t = e.topics.map(decode);
    if (t[0] !== "transfer" || t[2] !== account) continue;
    const d = decode(e.data) as Record<string, Uint8Array>;
    const s = ecdh(vk, pointFromBytes(d.r_e_point!));
    const sigma = fromBytes(d.sigma!);
    out.push({
      txHash: e.txHash,
      ledger: e.ledger,
      from: String(t[1]),
      amount: decryptWithDomain(fromBytes(d.v_tilde!), DOMAIN.TRANSFER_AMOUNT, s, sigma),
      rTransfer: deriveTransferBlind(s, sigma),
    });
  }
  return out;
}

/** The opening of the receiving balance built from `payments` (sum of amounts and blindings mod q). */
export function receivingOpening(payments: IncomingPayment[]): Opening {
  return payments.reduce((o, p) => ({ v: o.v + p.amount, r: addModQ(o.r, p.rTransfer) }), { v: 0n, r: 0n });
}

/** True iff the decrypted payments open the on-chain receiving commitment. */
export function paymentsOpen(payments: IncomingPayment[], receiving: Point): boolean {
  const o = receivingOpening(payments);
  return commit(o.v, o.r).equals(receiving);
}

/**
 * The vault's spendable opening rebuilt from its own events (oldest first):
 * the last outgoing transfer sets (v, r) from its encrypted balance and its
 * sigma; each later deposit adds (amount, 0), folded in by the merge that
 * follows it in fund_run. Before any transfer the opening is (deposits, 0).
 */
export function recoverVaultState(events: SavedEvent[], token: string, vault: string, vaultVk: bigint): Opening {
  const mine = events.filter((e) => e.contractId === token).sort((a, b) => a.ledger - b.ledger);
  let state: Opening = { v: 0n, r: 0n };
  for (const e of mine) {
    const t = e.topics.map(decode);
    if (t[0] === "transfer" && t[1] === vault) {
      const d = decode(e.data) as Record<string, Uint8Array>;
      const sigma = fromBytes(d.sigma!);
      state = {
        v: decryptWithDomain(fromBytes(d.b_tilde!), DOMAIN.ENCRYPTED_BALANCE, vaultVk, sigma),
        r: deriveSpendR(vaultVk, sigma),
      };
    } else if (t[0] === "deposit" && t[2] === vault) {
      const amount = BigInt(String((decode(e.data) as { amount?: unknown }).amount ?? decode(e.data)));
      state = { v: state.v + amount, r: state.r };
    }
  }
  return state;
}

// ---- wallet backups ---------------------------------------------------------

/** A wallet backup file. It holds keys and hidden salaries: keep it private. */
export interface WalletBackup {
  kind: "payday-wallet-backup";
  version: 1;
  network: string;
  createdAt: string;
  wallets: unknown;
}

/** Parses a wallet backup file; throws if it is not one. */
export function parseBackup(text: string): WalletBackup {
  const b = JSON.parse(text) as WalletBackup;
  if (b.kind !== "payday-wallet-backup" || b.version !== 1) throw new Error("not a Private Payday wallet backup");
  return b;
}
