// Auditor view: decrypts each of a vault's payments through the sender-auditor
// channel of the token's transfer events, with the company auditor's secret.
import { auditTransferSenderChannel, pointFromBytes } from "stellar-confidential-token-sdk";
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { fromBytes } from "./curve.ts";
import type { SavedEvent } from "./verify.ts";

export interface AuditRow {
  txHash: string;
  to: string;
  amount: bigint;
}

/** Decrypts the vault's outgoing transfers among `events` with the company auditor secret. */
export function decryptForAuditor(events: SavedEvent[], vault: string, token: string, auditorSecret: bigint): AuditRow[] {
  const rows: AuditRow[] = [];
  for (const e of events) {
    if (e.contractId !== token) continue;
    const t = e.topics.map((x) => scValToNative(xdr.ScVal.fromXDR(x, "base64")));
    if (t[0] !== "transfer" || t[1] !== vault) continue;
    const d = scValToNative(xdr.ScVal.fromXDR(e.data, "base64")) as Record<string, Uint8Array>;
    const ev = {
      rE: pointFromBytes(d.r_e_point!),
      sigma: fromBytes(d.sigma!),
      vAudS: fromBytes(d.v_tilde_aud_s!),
      bAudS: fromBytes(d.b_tilde_aud_s!),
      rAudS: fromBytes(d.r_tilde_aud_s!),
    };
    const ch = auditTransferSenderChannel(auditorSecret, ev as never);
    rows.push({ txHash: e.txHash, to: String(t[2]), amount: ch.amount });
  }
  return rows;
}
