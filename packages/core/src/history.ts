// Opening an account or vault from a saved state plus only the events since it (RPC keeps about 7 days).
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

/** A vault's saved openings and the last ledger whose events are in them. */
export interface SavedVaultState {
  /** The spendable opening. */
  state: Opening;
  /** What was received and not merged yet. Missing when unknown, as in states saved up to v0.3.0. */
  receiving?: Opening;
  ledger: number;
}

/**
 * The vault's openings: from a saved state, or from `candidates` (spendable openings the employer's browser
 * expects, such as the one after a prepared payday), and the events since; or from every event RPC keeps.
 * Anyone can send money to a vault, and the next funding merges it: it counts as spendable only then. Each
 * opening is checked against chain on its own; one that can't be opened stays unknown.
 */
export async function readVaultState(rpc: Rpc, token: string, vault: string, vaultVk: bigint, saved?: SavedVaultState | null, candidates: Opening[] = []): Promise<SavedVaultState> {
  const [acct, win] = await Promise.all([confidentialAccount(rpc, token, vault), rpcWindow(rpc)]);
  const events = async (from?: number) => (await fetchAccountEvents(rpc, token, vault, from)).filter((e) => e.ledger <= win.latest);
  const apply = (events: SavedEvent[], from: AccountState) => applyAccountEvents(events, token, vault, vaultVk, from).state;
  if (saved?.receiving && saved.ledger + 1 >= win.oldest) {
    // The usual case, without reading the whole week again.
    const s = apply(await events(saved.ledger + 1), { spendable: saved.state, receiving: saved.receiving });
    if (opens(s.spendable, acct.spendable) && opens(s.receiving, acct.receiving)) return { state: s.spendable, receiving: s.receiving, ledger: win.latest };
  }
  const all = await events();
  const upTo = saved?.ledger ?? -1;
  const receiving = saved?.receiving ?? apply(all.filter((e) => e.ledger <= upTo), { spendable: ZERO, receiving: ZERO }).receiving;
  const since = all.filter((e) => e.ledger > upTo);
  const known = [...(saved ? [saved.state] : []), ...candidates];
  const tries = [...known.map((spendable) => apply(since, { spendable, receiving })), apply(all, { spendable: ZERO, receiving: ZERO })];
  const state = [...tries.map((t) => t.spendable), ...known].find((o) => opens(o, acct.spendable));
  if (!state) throw new BalanceUnknown("the vault balance on chain does not match what this browser can rebuild (Stellar RPC keeps about 7 days of events), and no saved state opens it: load the employer backup");
  const waiting = [...tries.map((t) => t.receiving), receiving].find((o) => opens(o, acct.receiving));
  return { state, ...(waiting ? { receiving: waiting } : {}), ledger: win.latest };
}
