// Reading a confidential account or a vault from a saved state plus only the
// events since it. Stellar RPC keeps events for about 7 days; a state saved
// in the browser (or in a backup file) keeps the balance usable after that.
// Every result is checked against the commitments on chain before it is used.
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { DOMAIN, decryptWithDomain, deriveSpendR, deriveTransferBlind, ecdh, pointFromBytes, type KeyPair } from "stellar-confidential-token-sdk";
import { addModQ, commit, fromBytes, type Point } from "./curve.ts";
import { sc, withRetry, type Rpc } from "./chain.ts";
import { confidentialAccount, type Opening } from "./payment.ts";
import { fetchFilteredEvents, type SavedEvent } from "./verify.ts";
import type { AccountState } from "./withdraw.ts";

const decode = (b64: string) => scValToNative(xdr.ScVal.fromXDR(b64, "base64"));
const sym = (s: string) => xdr.ScVal.scvSymbol(s).toXDR("base64");
const opens = (o: Opening, c: Point) => commit(o.v, o.r).equals(c);
const ZERO: Opening = { v: 0n, r: 0n };

/** A state saved after a read: the openings and the last ledger whose events are in it. */
export interface SavedAccountState {
  spendable: Opening;
  receiving: Opening;
  ledger: number;
}

export interface HistoryRow {
  txHash: string;
  ledger: number;
  kind: "received" | "sent" | "withdrawn" | "deposited";
  /** The other account: the sender of a payment received, the recipient of a send. */
  other?: string;
  amount: bigint;
}

export class BalanceUnknown extends Error {}

/** The ledgers Stellar RPC still has events for. */
export async function rpcWindow(rpc: Rpc): Promise<{ oldest: number; latest: number }> {
  const h = (await withRetry("getHealth", () => rpc.server.getHealth())) as { oldestLedger?: number; latestLedger?: number };
  return { oldest: Number(h.oldestLedger ?? 0), latest: Number(h.latestLedger ?? 0) };
}

/** Only the token events that touch `account` (five topic filters), from `startLedger`. */
export function fetchAccountEvents(rpc: Rpc, token: string, account: string, startLedger?: number): Promise<SavedEvent[]> {
  const a = sc.addr(account).toXDR("base64");
  return fetchFilteredEvents(
    rpc,
    [
      { type: "contract", contractIds: [token], topics: [[sym("transfer"), "*", a]] },
      { type: "contract", contractIds: [token], topics: [[sym("transfer"), a, "*"]] },
      { type: "contract", contractIds: [token], topics: [[sym("withdraw"), a, "*"]] },
      { type: "contract", contractIds: [token], topics: [[sym("merge"), a]] },
      { type: "contract", contractIds: [token], topics: [[sym("deposit"), "*", a]] },
    ],
    startLedger,
  );
}

/** Applies an account's events, oldest first, to `from`: the new openings and what each event was. */
export function applyAccountEvents(events: SavedEvent[], token: string, account: string, vk: bigint, from: AccountState): { state: AccountState; rows: HistoryRow[] } {
  let { spendable, receiving } = from;
  const rows: HistoryRow[] = [];
  for (const e of [...events].sort((x, y) => x.ledger - y.ledger)) {
    if (e.contractId !== token) continue;
    const t = e.topics.map(decode);
    const kind = t[0];
    if (kind === "transfer" && t[2] === account) {
      const d = decode(e.data) as Record<string, Uint8Array>;
      const s = ecdh(vk, pointFromBytes(d.r_e_point!));
      const sigma = fromBytes(d.sigma!);
      const amount = decryptWithDomain(fromBytes(d.v_tilde!), DOMAIN.TRANSFER_AMOUNT, s, sigma);
      receiving = { v: receiving.v + amount, r: addModQ(receiving.r, deriveTransferBlind(s, sigma)) };
      rows.push({ txHash: e.txHash, ledger: e.ledger, kind: "received", other: String(t[1]), amount });
    }
    if ((kind === "transfer" || kind === "withdraw") && t[1] === account) {
      const d = decode(e.data) as Record<string, Uint8Array>;
      const sigma = fromBytes(d.sigma!);
      const next = { v: decryptWithDomain(fromBytes(d.b_tilde!), DOMAIN.ENCRYPTED_BALANCE, vk, sigma), r: deriveSpendR(vk, sigma) };
      rows.push({ txHash: e.txHash, ledger: e.ledger, kind: kind === "transfer" ? "sent" : "withdrawn", other: kind === "transfer" ? String(t[2]) : undefined, amount: spendable.v - next.v });
      spendable = next;
    } else if (kind === "deposit" && t[2] === account) {
      const amount = BigInt(String((decode(e.data) as { amount?: unknown }).amount ?? decode(e.data)));
      receiving = { v: receiving.v + amount, r: receiving.r };
      rows.push({ txHash: e.txHash, ledger: e.ledger, kind: "deposited", amount });
    } else if (kind === "merge" && t[1] === account) {
      spendable = { v: spendable.v + receiving.v, r: addModQ(spendable.r, receiving.r) };
      receiving = ZERO;
    }
  }
  return { state: { spendable, receiving }, rows };
}

/**
 * The account's openings, from a saved state and the events since it when
 * there is one, else from every event RPC still keeps. Checked against the
 * commitments on chain; throws BalanceUnknown when nothing opens them.
 */
export async function readAccountState(rpc: Rpc, token: string, account: string, keys: KeyPair, saved?: SavedAccountState | null) {
  const [acct, win] = await Promise.all([confidentialAccount(rpc, token, account), rpcWindow(rpc)]);
  const ok = (s: AccountState) => opens(s.spendable, acct.spendable) && opens(s.receiving, acct.receiving);
  const done = (state: AccountState, rows: HistoryRow[], source: "saved" | "events") => ({ state, rows, ledger: win.latest, total: state.spendable.v + state.receiving.v, auditorId: acct.auditorId, source });
  if (saved) {
    const evs = (await fetchAccountEvents(rpc, token, account, Math.max(saved.ledger + 1, win.oldest))).filter((e) => e.ledger > saved.ledger && e.ledger <= win.latest);
    const r = applyAccountEvents(evs, token, account, keys.vk, saved);
    if (ok(r.state)) return done(r.state, r.rows, "saved");
    // Nothing changed since the save (the events between were dropped, or there were none).
    if (ok(saved)) return done({ spendable: saved.spendable, receiving: saved.receiving }, [], "saved");
  }
  const all = (await fetchAccountEvents(rpc, token, account)).filter((e) => e.ledger <= win.latest);
  const r = applyAccountEvents(all, token, account, keys.vk, { spendable: ZERO, receiving: ZERO });
  if (ok(r.state)) return done(r.state, r.rows, "events");
  throw new BalanceUnknown("your balance on chain does not match the payments Stellar RPC still keeps (about 7 days), and this browser has no saved state that opens it: load your backup");
}

/** A vault's saved spendable opening and the last ledger whose events are in it. */
export interface SavedVaultState {
  state: Opening;
  ledger: number;
}

/**
 * The vault's spendable opening: from a saved state and the events since it,
 * or from every event RPC keeps, or from `candidates` (states the employer's
 * browser expects, such as the one after a prepared payday). Checked against chain.
 */
export async function readVaultState(rpc: Rpc, token: string, vault: string, vaultVk: bigint, saved?: SavedVaultState | null, candidates: Opening[] = []): Promise<SavedVaultState> {
  const [acct, win] = await Promise.all([confidentialAccount(rpc, token, vault), rpcWindow(rpc)]);
  const ok = (o: Opening) => opens(o, acct.spendable);
  const v = sc.addr(vault).toXDR("base64");
  const read = async (from: Opening, start?: number, after = -1) => {
    const evs = (await fetchFilteredEvents(rpc, [
      { type: "contract", contractIds: [token], topics: [[sym("transfer"), v, "*"]] },
      { type: "contract", contractIds: [token], topics: [[sym("deposit"), "*", v]] },
    ], start)).filter((e) => e.ledger > after && e.ledger <= win.latest).sort((a, b) => a.ledger - b.ledger);
    let state = from;
    for (const e of evs) {
      const t = e.topics.map(decode);
      if (t[0] === "transfer" && t[1] === vault) {
        const d = decode(e.data) as Record<string, Uint8Array>;
        const sigma = fromBytes(d.sigma!);
        state = { v: decryptWithDomain(fromBytes(d.b_tilde!), DOMAIN.ENCRYPTED_BALANCE, vaultVk, sigma), r: deriveSpendR(vaultVk, sigma) };
      } else if (t[0] === "deposit" && t[2] === vault) {
        state = { v: state.v + BigInt(String((decode(e.data) as { amount?: unknown }).amount ?? decode(e.data))), r: state.r };
      }
    }
    return state;
  };
  if (saved) {
    const s = await read(saved.state, Math.max(saved.ledger + 1, win.oldest), saved.ledger);
    if (ok(s)) return { state: s, ledger: win.latest };
    if (ok(saved.state)) return { state: saved.state, ledger: win.latest };
  }
  for (const c of candidates) if (ok(c)) return { state: c, ledger: win.latest };
  const s = await read(ZERO);
  if (ok(s)) return { state: s, ledger: win.latest };
  throw new BalanceUnknown("the vault balance on chain does not match what this browser can rebuild (Stellar RPC keeps about 7 days of events), and no saved state opens it: load the employer backup");
}
