// Public verification. `collectSnapshot` reads everything from Stellar RPC;
// check 6 may fall back to a saved copy of the run's events. `evaluate` is
// pure, so its verdicts are testable.
import { scValToNative, xdr, type rpc } from "@stellar/stellar-sdk";
import { checkFunding, checkMatch, fromBytes, hex, isIdentityPoint, pointFrom, sumPoints, type Point } from "./curve.ts";
import { Rpc, TxFailed, sc, withRetry } from "./chain.ts";
import {
  AgreementStatus,
  FactoryClient,
  ItemStatus,
  RunStatus,
  RUN_STATUS_NAME,
  VaultClient,
  type Agreement,
  type Company,
  type Deployment,
  type Item,
  type Run,
} from "./vault.ts";

export type CheckStatus = "passed" | "failed" | "incomplete" | "not_checked";
export type Source = "rpc" | "saved copy";

export interface Check {
  id: number;
  name: string;
  status: CheckStatus;
  detail: string;
  source?: Source;
}

export interface ItemRow {
  agreementId: number;
  worker: string;
  status: string;
  match: boolean | null;
  transferTx: string | null;
  transferSource: Source | null;
}

/** Verdicts, with the CLI's exit code for each. */
export type VerificationResult = "VERIFIED" | "FAILED" | "INCOMPLETE" | "COULD_NOT_CHECK" | "NO_RUN";
export const EXIT_CODES: Record<VerificationResult, number> = { VERIFIED: 0, FAILED: 1, INCOMPLETE: 2, COULD_NOT_CHECK: 3, NO_RUN: 4 };

/** The seven checks, in order, with the names reports use. */
export const CHECK_NAMES: Record<number, string> = {
  1: "Vault runs the reviewed code",
  2: "Token, verifier and verification keys match the deployment",
  3: "Every worker signed",
  4: "Fully funded",
  5: "Paid equals agreed",
  6: "Money really moved",
  7: "Complete",
};

export interface VerificationReport {
  result: VerificationResult;
  /** For NO_RUN and COULD_NOT_CHECK: one plain sentence. */
  message?: string;
  /** For COULD_NOT_CHECK: what could not be read, and the error. */
  problem?: { what: string; error: string };
  /** The run's money: symbol and decimals read from the underlying token. */
  asset: { symbol: string; decimals: number };
  /** The result, or "VERIFIED (6 of 7 checks)" when check 6 could not be made. */
  label: string;
  vault: string;
  period: number;
  company: { name: string; employer: string; reclaimDelaySecs: number; reclaimDelayNote: string } | null;
  run: {
    status: string;
    rosterLen: number;
    settled: number;
    reclaimed: number;
    total: bigint;
    reopened: number;
    payBy: number;
    overdue: boolean;
  } | null;
  checks: Check[];
  items: ItemRow[];
}

/** A settled transfer seen in events: the vault's item_settled and the token's transfer in one transaction. */
export interface TransferEvidence {
  txHash: string;
  /** The token emitted a transfer from the vault to the item's worker in that transaction. */
  tokenTransferToWorker: boolean;
  source: Source;
}

export interface Snapshot {
  vault: string;
  period: number;
  now: number;
  vaultWasmHash: string | null;
  isCompany: boolean;
  /** Null when there is no payroll vault at the address. */
  company: Company | null;
  token: {
    wasmHash: string | null;
    verifier: unknown;
    auditor: unknown;
    underlying: unknown;
    /** The token's stored address field, compared with the one in the vault's plan checks. */
    addrF?: unknown;
    /** The vault's plan checks (`get_checks`); "none" for an earlier vault without them. */
    planChecks?: { verifier: string; auditors: string; addr_f: Uint8Array } | "none";
  };
  verifier: { wasmHash: string | null; admin: unknown; managerCount: number; vkSha256: Record<string, string | null> };
  run: Run | null;
  items: Item[];
  agreements: Record<number, Agreement | null>;
  /** Per settled agreement id. Missing = no event evidence available. */
  transfers: Record<number, TransferEvidence>;
  asset?: { symbol: string; decimals: number };
}

/** The verifier's circuit ids (OpenZeppelin `CircuitType`). */
export const CIRCUIT_IDS: Record<string, number> = {
  register: 0,
  withdraw: 1,
  transfer: 2,
  spender_transfer: 3,
  set_spender: 4,
  clawback: 100,
};

const DEMO_RECLAIM_DELAY_SECS = 300;

const eqBytes = (a?: Uint8Array | null, b?: Uint8Array | null) => !!a && !!b && hex(a) === hex(b);
const isFundedStatus = (s: number) => s === RunStatus.Funded || s === RunStatus.Settled || s === RunStatus.ClosedIncomplete;

/** The seven checks and the verdict for a snapshot. Pure. */
export function evaluate(s: Snapshot, dep: Deployment): VerificationReport {
  const checks: Check[] = [];
  const push = (id: number, name: string, status: CheckStatus, detail: string, source?: Source) =>
    checks.push({ id, name, status, detail, ...(source ? { source } : {}) });
  const run = s.run;

  if (!s.company) {
    push(1, CHECK_NAMES[1]!, "failed", "there is no payroll vault at this address");
    return finish(s, checks, [], dep);
  }

  {
    const codeOk = s.vaultWasmHash === dep.wasm_hashes.payday_vault;
    const why = [
      codeOk ? "vault code matches the published hash" : `vault code ${s.vaultWasmHash ?? "unknown"} is not the published ${dep.wasm_hashes.payday_vault}`,
      s.isCompany ? "created by the published factory" : "not created by this project's current factory",
    ];
    push(1, "Vault runs the reviewed code", codeOk && s.isCompany ? "passed" : "failed", why.join("; "));
  }

  {
    const c = dep.contracts;
    const problems: string[] = [];
    if (s.company.token !== c.token) problems.push("vault uses another token");
    if (s.company.usdc !== c.underlying) problems.push("vault uses another underlying asset");
    if (s.token.wasmHash !== dep.wasm_hashes.confidential_usdc) problems.push("token code differs");
    if (s.token.verifier !== c.verifier) problems.push("token uses another verifier");
    if (s.token.auditor !== c.auditors) problems.push("token uses another auditor registry");
    if (s.token.underlying !== c.underlying) problems.push("token wraps another asset");
    if (s.verifier.wasmHash !== dep.wasm_hashes.confidential_verifier_example) problems.push("verifier code differs");
    if (s.verifier.admin != null) problems.push("verifier still has an admin");
    if (s.verifier.managerCount !== 0) problems.push("verifier still has a manager who could swap keys");
    for (const [name, want] of Object.entries(dep.verification_keys_sha256)) {
      if (s.verifier.vkSha256[name] !== want) problems.push(`verification key ${name} differs`);
    }
    const pc = s.token.planChecks;
    if (pc && pc !== "none") {
      if (pc.verifier !== s.token.verifier) problems.push("vault checks plans with another verifier than the token's");
      if (pc.auditors !== s.token.auditor) problems.push("vault checks plans with another auditor registry than the token's");
      if (!eqBytes(pc.addr_f, s.token.addrF as Uint8Array)) problems.push("vault checks plans with another token address field than the token's");
    }
    push(2, "Token, verifier and verification keys match the deployment", problems.length ? "failed" : "passed",
      problems.length ? problems.join("; ") : "token, verifier, six verification keys; no one can change them");
  }

  if (!run) return finish(s, checks, [], dep);

  {
    const bad: number[] = [];
    for (const it of s.items) {
      const a = s.agreements[it.agreement_id];
      const accepted = !!a && Number(a.accepted_at) > 0 && (a.status === AgreementStatus.Active || a.status === AgreementStatus.Ended);
      if (!accepted || a!.worker !== it.worker || !eqBytes(a!.c_agreed, it.c_agreed)) bad.push(it.agreement_id);
    }
    push(3, "Every worker signed", bad.length ? "failed" : "passed",
      bad.length ? `not accepted by the worker: agreements ${bad.join(", ")}` : `${s.items.length}/${run.roster_len} agreements accepted by their workers`);
  }

  {
    const sum = sumPoints(s.items.map((i) => pointFrom(i.c_agreed)));
    const cSum = pointFrom(run.c_sum);
    const sumOk = s.items.length === run.roster_len && (sum ? sum.equals(cSum) : isIdentityPoint(cSum));
    if (!sumOk) {
      push(4, "Fully funded", "failed", `roster items (${s.items.length}) do not add up to the run's commitment sum (roster of ${run.roster_len})`);
    } else if (run.roster_len === 0) {
      push(4, "Fully funded", "passed", "empty roster, nothing to fund");
    } else if (!isFundedStatus(run.status)) {
      push(4, "Fully funded", "incomplete", "not funded yet");
    } else if (!run.r_sum) {
      push(4, "Fully funded", "failed", "this vault code does not store r_sum, so funding cannot be checked from state");
    } else {
      const ok = checkFunding(cSum, BigInt(run.total), fromBytes(run.r_sum));
      push(4, "Fully funded", ok ? "passed" : "failed", ok ? `the hidden salaries add up to the total${run.status === RunStatus.Funded ? "; until payday is set, this does not prove that everyone can be paid" : ""}` : "total and r_sum do not open the commitment sum");
    }
  }

  const rows: ItemRow[] = s.items.map((it) => {
    const paid = it.status === ItemStatus.Settled || it.status === ItemStatus.Reclaimed;
    const match = paid && it.c_transfer && it.delta
      ? checkMatch(pointFrom(it.c_agreed), pointFrom(it.c_transfer), fromBytes(it.delta))
      : paid ? false : null;
    const ev = s.transfers[it.agreement_id];
    return {
      agreementId: it.agreement_id,
      worker: it.worker,
      status: ["Pending", "Settled", "Released", "Reclaimed"][it.status] ?? String(it.status),
      match,
      transferTx: ev?.txHash ?? null,
      transferSource: ev?.source ?? null,
    };
  });
  {
    const paid = rows.filter((r) => r.match !== null);
    const bad = paid.filter((r) => !r.match);
    push(5, "Paid equals agreed", bad.length ? "failed" : "passed",
      bad.length ? `payment does not match the agreement: ${bad.map((r) => r.agreementId).join(", ")}` : `${paid.length}/${run.roster_len} payments match their agreements`);
  }

  {
    const settled = s.items.filter((i) => i.status === ItemStatus.Settled);
    const missing = settled.filter((i) => !s.transfers[i.agreement_id]);
    const wrong = settled.filter((i) => s.transfers[i.agreement_id] && !s.transfers[i.agreement_id]!.tokenTransferToWorker);
    const sources = new Set(settled.map((i) => s.transfers[i.agreement_id]?.source).filter(Boolean) as Source[]);
    const source: Source | undefined = sources.has("saved copy") ? "saved copy" : sources.has("rpc") ? "rpc" : undefined;
    if (wrong.length) {
      push(6, "Money really moved", "failed", `no token transfer to the worker in the settling transaction: ${wrong.map((i) => i.agreement_id).join(", ")}`, source);
    } else if (missing.length) {
      push(6, "Money really moved", "not_checked", `events for ${missing.length} payment(s) are no longer on RPC and no saved copy has them`, source);
    } else {
      push(6, "Money really moved", "passed",
        `${settled.length} token transfers from the vault to the worker${source === "saved copy" ? " (from saved copy)" : ""}`, source);
    }
  }

  {
    const settledItems = s.items.filter((i) => i.status === ItemStatus.Settled).length;
    if (settledItems !== run.settled) {
      push(7, "Complete", "failed", `run counts ${run.settled} settled but ${settledItems} items are settled`);
    } else if (run.status === RunStatus.Settled && run.settled === run.roster_len) {
      push(7, "Complete", "passed", `${run.settled}/${run.roster_len} paid, 0 outstanding`);
    } else if (run.status === RunStatus.Settled) {
      push(7, "Complete", "failed", `marked Settled with ${run.settled}/${run.roster_len} paid`);
    } else {
      push(7, "Complete", "incomplete", `${RUN_STATUS_NAME[run.status] ?? run.status}: ${run.settled}/${run.roster_len} paid, ${run.reclaimed} reclaimed, ${run.roster_len - run.settled - run.reclaimed} outstanding`);
    }
  }

  return finish(s, checks, rows, dep);
}

function finish(s: Snapshot, checks: Check[], items: ItemRow[], _dep: Deployment): VerificationReport {
  const failed = checks.some((c) => c.status === "failed");
  if (!failed && !s.run) {
    return {
      result: "NO_RUN",
      label: "NO_RUN",
      message: `This vault has no payroll run for ${monthName(s.period)} (period ${s.period}).`,
      asset: s.asset ?? { symbol: "", decimals: 7 },
      vault: s.vault,
      period: s.period,
      company: s.company ? companyInfo(s.company) : null,
      run: null,
      checks,
      items: [],
    };
  }
  const incomplete = checks.some((c) => c.status === "incomplete");
  const unchecked = checks.filter((c) => c.status === "not_checked");
  let result: VerificationReport["result"];
  let label: string;
  if (failed) {
    result = "FAILED";
    label = "FAILED";
  } else if (incomplete || unchecked.some((c) => c.id !== 6)) {
    result = "INCOMPLETE";
    label = "INCOMPLETE";
  } else {
    result = "VERIFIED";
    const passed = checks.filter((c) => c.status === "passed").length;
    label = unchecked.length ? `VERIFIED (${passed} of ${checks.length} checks)` : "VERIFIED";
  }
  const run = s.run;
  return {
    result,
    label,
    asset: s.asset ?? { symbol: "", decimals: 7 },
    vault: s.vault,
    period: s.period,
    company: s.company ? companyInfo(s.company) : null,
    run: run
      ? {
          status: RUN_STATUS_NAME[run.status] ?? String(run.status),
          rosterLen: run.roster_len,
          settled: run.settled,
          reclaimed: run.reclaimed,
          total: BigInt(run.total),
          reopened: run.reopened,
          payBy: Number(run.pay_by),
          overdue: (run.status === RunStatus.Open || run.status === RunStatus.Funded) && s.now > Number(run.pay_by),
        }
      : null,
    checks,
    items,
  };
}

function companyInfo(c: Company): NonNullable<VerificationReport["company"]> {
  const delay = Number(c.reclaim_delay_secs);
  return { name: c.name, employer: c.employer, reclaimDelaySecs: delay, reclaimDelayNote: delay === DEMO_RECLAIM_DELAY_SECS ? "demo setting" : "" };
}

/** "December 2026" for period 202612. */
export function monthName(period: number): string {
  const y = Math.floor(period / 100);
  const m = period % 100;
  if (m < 1 || m > 12) return String(period);
  return `${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1]} ${y}`;
}

/** One contract event, portable: topics and data as base64 XDR. */
export interface SavedEvent {
  txHash: string;
  ledger: number;
  contractId: string;
  topics: string[];
  data: string;
}

/** A saved copy of a run's events, committed with official runs. */
export interface SavedRun {
  kind: "payday-saved-run";
  network: string;
  vault: string;
  period: number;
  token: string;
  savedAt: string;
  events: SavedEvent[];
  transactions: Record<string, string>;
}

const scB64 = (v: xdr.ScVal): string => (v as unknown as { toXDR(f: "base64"): string }).toXDR("base64");
const scFrom = (s: string): xdr.ScVal => xdr.ScVal.fromXDR(s, "base64");

function eventContractId(e: rpc.Api.EventResponse): string {
  const c = e.contractId as unknown;
  if (typeof c === "string") return c;
  if (c && typeof (c as { contractId?: () => string }).contractId === "function") return (c as { contractId: () => string }).contractId();
  return String(c);
}

/** The ledger a getEvents cursor points at (its TOID's high 32 bits). */
function cursorLedger(cursor: string | undefined): number {
  if (!cursor) return 0;
  try {
    return Number(BigInt(cursor.split("-")[0]!) >> 32n);
  } catch {
    return 0;
  }
}

/**
 * Every event of the vault and the token in the RPC window, from `startLedger`
 * on. RPC scans a limited ledger range per request and may answer with an
 * empty page and a cursor, so this pages until the cursor reaches the tip.
 */
export async function fetchRunEvents(r: Rpc, vault: string, token: string, startLedger?: number, endLedger?: number): Promise<SavedEvent[]> {
  return fetchContractEvents(r, [vault, token], startLedger, endLedger);
}

/** Every event of `contractIds` in the RPC window, from `startLedger` to `endLedger`. */
export async function fetchContractEvents(r: Rpc, contractIds: string[], startLedger?: number, endLedger?: number): Promise<SavedEvent[]> {
  return fetchFiltered(r, [{ type: "contract" as const, contractIds }], startLedger, endLedger);
}

/** Only what check 6 needs: the vault's item_settled events and the token's transfers from the vault. */
export async function fetchSettlementEvents(r: Rpc, vault: string, token: string, startLedger?: number, endLedger?: number): Promise<SavedEvent[]> {
  const sym = (s: string) => scB64(xdr.ScVal.scvSymbol(s));
  const addr = scB64(sc.addr(vault));
  return fetchFiltered(
    r,
    [
      { type: "contract" as const, contractIds: [vault], topics: [[sym("item_settled"), "*", "*"]] },
      { type: "contract" as const, contractIds: [token], topics: [[sym("transfer"), addr, "*"]] },
    ],
    startLedger,
    endLedger,
  );
}

/** Without `contractIds`: events of every contract that match the topics. */
export type EventFilter = { type: "contract"; contractIds?: string[]; topics?: string[][] };

/** Events matching `filters` (contract ids and topic patterns), from `startLedger`. */
export function fetchFilteredEvents(r: Rpc, filters: EventFilter[], startLedger?: number, endLedger?: number): Promise<SavedEvent[]> {
  return fetchFiltered(r, filters, startLedger, endLedger);
}

async function fetchFiltered(r: Rpc, filters: EventFilter[], startLedger?: number, endLedger?: number): Promise<SavedEvent[]> {
  try {
    return await fetchEventsFrom(r, filters, startLedger, endLedger, 0);
  } catch (e) {
    // RPC prunes its oldest ledgers continuously; a start that fell out of the window between
    // reading it and asking is refused. Retry once with a margin, giving up the oldest few minutes.
    if (!/startLedger must be within/i.test(String((e as Error)?.message ?? e))) throw e;
    return fetchEventsFrom(r, filters, startLedger, endLedger, WINDOW_MARGIN);
  }
}

/** Ledgers kept between the start and RPC's oldest ledger on a retry, so the start is not pruned mid-request. */
const WINDOW_MARGIN = 120;

async function fetchEventsFrom(r: Rpc, filters: EventFilter[], startLedger: number | undefined, endLedger: number | undefined, margin: number): Promise<SavedEvent[]> {
  const health = (await withRetry("getHealth", () => r.server.getHealth())) as { oldestLedger?: number; latestLedger?: number };
  const oldest = Number(health.oldestLedger ?? 0) + margin;
  const start = Math.max(startLedger ?? oldest, oldest);
  // Nothing to read yet (a start after the latest ledger): no events, not an error.
  if (health.latestLedger !== undefined && start > Number(health.latestLedger)) return [];
  // A range that ended before the oldest ledger RPC keeps: its events are gone. RPC would refuse to be asked.
  if (endLedger !== undefined && endLedger <= start) return [];
  const out: SavedEvent[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 500; page++) {
    const res = cursor
      ? await withRetry("getEvents", () => r.server.getEvents({ cursor: cursor!, filters, limit: 200 }))
      : await withRetry("getEvents", () => r.server.getEvents({ startLedger: start, ...(endLedger ? { endLedger } : {}), filters, limit: 200 } as rpc.Api.GetEventsRequest));
    for (const e of res.events) {
      out.push({ txHash: e.txHash, ledger: e.ledger, contractId: eventContractId(e), topics: e.topic.map(scB64), data: scB64(e.value) });
    }
    const next = res.cursor;
    const reached = cursorLedger(next) >= Math.min(Number(res.latestLedger) - 1, endLedger ?? Infinity);
    if (!next || next === cursor || (res.events.length < 200 && reached)) break;
    cursor = next;
  }
  return out;
}

/** Pairs each item_settled of `period` with the token transfer of the same transaction. */
export function transfersFromEvents(events: SavedEvent[], vault: string, token: string, period: number, items: Item[], source: Source) {
  const out: Record<number, TransferEvidence> = {};
  const byTx = new Map<string, SavedEvent[]>();
  for (const e of events) byTx.set(e.txHash, [...(byTx.get(e.txHash) ?? []), e]);
  for (const e of events) {
    if (e.contractId !== vault) continue;
    const t = e.topics.map((x) => scValToNative(scFrom(x)));
    if (t[0] !== "item_settled" || Number(t[1]) !== period) continue;
    const id = Number(t[2]);
    const item = items.find((i) => i.agreement_id === id);
    if (!item) continue;
    const sameTx = byTx.get(e.txHash) ?? [];
    const toWorker = sameTx.some((x) => {
      if (x.contractId !== token) return false;
      const tt = x.topics.map((y) => scValToNative(scFrom(y)));
      return tt[0] === "transfer" && tt[1] === vault && tt[2] === item.worker;
    });
    out[id] = { txHash: e.txHash, tokenTransferToWorker: toWorker, source };
  }
  return out;
}

/**
 * The ledgers that closed around two Unix times, estimated from the close
 * times of RPC's oldest and latest ledgers, with a margin of `margin` ledgers.
 */
async function ledgerWindow(r: Rpc, fromTime: number, toTime: number, margin = 720): Promise<[number, number]> {
  const h = (await withRetry("getHealth", () => r.server.getHealth())) as {
    oldestLedger?: number;
    latestLedger?: number;
    oldestLedgerCloseTime?: string;
    latestLedgerCloseTime?: string;
  };
  const [l0, l1] = [Number(h.oldestLedger), Number(h.latestLedger)];
  const [t0, t1] = [Number(h.oldestLedgerCloseTime), Number(h.latestLedgerCloseTime)];
  if (!(l1 > l0) || !(t1 > t0)) throw new Error("RPC did not report its ledger window");
  const at = (t: number) => Math.round(l0 + ((t - t0) * (l1 - l0)) / (t1 - t0));
  return [Math.max(l0, at(fromTime) - margin), Math.min(l1, at(toTime) + margin)];
}

async function sha256Hex(b: Uint8Array): Promise<string> {
  const d = await globalThis.crypto.subtle.digest("SHA-256", b as unknown as ArrayBuffer);
  return hex(new Uint8Array(d));
}

/** A read that kept failing: the verdict is COULD_NOT_CHECK, never FAILED. */
export class CouldNotCheck extends Error {
  constructor(
    readonly what: string,
    readonly error: string,
  ) {
    super(`could not read ${what} from Stellar RPC: ${error}`);
  }
}

/** Vault errors that mean "this does not exist": AgreementNotFound, RunNotFound, ItemNotFound. */
const NOT_FOUND_CODES = new Set([4, 15, 18]);

/** True only for a confirmed "not found": a missing ledger entry or a vault not-found error. */
export function isNotFound(e: unknown): boolean {
  if (e instanceof TxFailed && e.contractError !== undefined) return NOT_FOUND_CODES.has(e.contractError);
  const t = String((e as Error)?.message ?? e);
  return /Error\(Storage, MissingValue\)|contract \S+ not found|\bMissingValue\b/.test(t);
}

/** How reads are retried. Tests set the delays to zero. */
export const readPolicy = { attempts: 3, delayMs: (attempt: number) => 400 * 3 ** (attempt - 1) };

/** Reads once, retrying any failure but a confirmed "not found", which returns null. */
export async function read<T>(what: string, fn: () => Promise<T>): Promise<T | null> {
  let last: unknown;
  for (let attempt = 1; attempt <= readPolicy.attempts; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (isNotFound(e)) return null;
      last = e;
      if (attempt < readPolicy.attempts) await new Promise((res) => setTimeout(res, readPolicy.delayMs(attempt)));
    }
  }
  throw new CouldNotCheck(what, String((last as Error)?.message ?? last));
}

/** Like `read`, for values that must exist. */
async function must<T>(what: string, fn: () => Promise<T>): Promise<T> {
  const v = await read(what, fn);
  if (v === null) throw new CouldNotCheck(what, "not found");
  return v;
}

/** Runs `fns` with at most `n` in flight. */
async function limited<T>(n: number, fns: (() => Promise<T>)[]): Promise<T[]> {
  const out: T[] = new Array(fns.length);
  let next = 0;
  const worker = async () => {
    while (next < fns.length) {
      const i = next++;
      out[i] = await fns[i]!();
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, fns.length) }, worker));
  return out;
}

/** Called with each check as soon as its data is read, before the verdict. */
export type OnCheck = (c: Check) => void;

/**
 * Reads everything verification needs from Stellar RPC, in parallel; check 6
 * may use `saved`. Throws CouldNotCheck when a read keeps failing.
 */
export async function collectSnapshot(
  r: Rpc,
  dep: Deployment,
  vault: string,
  period: number,
  saved?: SavedRun,
  onCheck?: OnCheck,
): Promise<Snapshot> {
  const v = new VaultClient(r, vault);
  const f = new FactoryClient(r, dep.contracts.factory);
  const emit = (s: Partial<Snapshot>, ids: number[]) => {
    if (!onCheck) return;
    const full = {
      vault,
      period,
      now: Math.floor(Date.now() / 1000),
      vaultWasmHash: null,
      isCompany: false,
      company: null,
      token: { wasmHash: null, verifier: null, auditor: null, underlying: null },
      verifier: { wasmHash: null, admin: null, managerCount: 0, vkSha256: {} },
      run: null,
      items: [],
      agreements: {},
      transfers: {},
      ...s,
    } as Snapshot;
    for (const c of evaluate(full, dep).checks) if (ids.includes(c.id)) onCheck(c);
  };

  const pCompany = read("the vault", () => v.company());
  const pCode = Promise.all([read("the vault's code", () => r.contractWasmHash(vault)), must("the factory's company list", () => f.isCompany(vault))]);
  // The deployment's token and verifier are read at once, in parallel with
  // the vault; if the vault points elsewhere they are read again from there.
  const readToken = async (id: string) => {
    const [store, wasmHash] = await Promise.all([must("the token", () => r.instanceStorage(id)), read("the token's code", () => r.contractWasmHash(id))]);
    return { id, wasmHash, verifier: store.get('["Verifier"]'), auditor: store.get('["Auditor"]'), underlying: store.get('["UnderlyingAsset"]'), addrF: store.get('["AddressAsField"]') };
  };
  const readVerifier = async (id: string) => {
    const names = Object.keys(dep.verification_keys_sha256);
    const [wasmHash, admin, managers, ...keys] = await limited<unknown>(8, [
      () => read("the verifier's code", () => r.contractWasmHash(id)),
      () => read("the verifier's admin", () => r.view(id, "get_admin")),
      () => must("the verifier's managers", () => r.view(id, "get_role_member_count", [sc.sym("manager")])),
      ...names.map((n) => async () => {
        const k = await read(`verification key ${n}`, () => r.view<Uint8Array>(id, "get_verification_key", [sc.u32(CIRCUIT_IDS[n]!)]));
        return k ? sha256Hex(k) : null;
      }),
    ]);
    const vkSha256: Record<string, string | null> = {};
    names.forEach((n, i) => (vkSha256[n] = (keys[i] as string | null) ?? null));
    return { id, wasmHash: wasmHash as string | null, admin, managerCount: Number(managers), vkSha256 };
  };
  const early = { token: readToken(dep.contracts.token), verifier: readVerifier(dep.contracts.verifier) };
  // Settled promises that are never awaited must not be reported as unhandled.
  early.token.catch(() => {});
  early.verifier.catch(() => {});
  // An earlier vault has no get_checks (reads as not found); a vault without checks
  // answers error 36. Any other failure is a read error.
  const pPlanChecks = read("the vault's plan checks", async () => {
    try {
      return await v.checks();
    } catch (e) {
      if (/#36\b|ChecksNotSet/.test(String((e as Error)?.message ?? e))) return "none" as const;
      throw e;
    }
  }).then((x) => x ?? ("none" as const));
  pPlanChecks.catch(() => {});
  const pToken = pCompany.then(async (company) => {
    if (!company) return null;
    const { id: _, ...token } = company.token === dep.contracts.token ? await early.token : await readToken(company.token);
    return { ...token, planChecks: await pPlanChecks };
  });
  const pVerifier = pToken.then(async (token) => {
    const id = String(token?.verifier ?? dep.contracts.verifier);
    const { id: _, ...v } = id === dep.contracts.verifier ? await early.verifier : await readVerifier(id);
    return v;
  });
  const pRun = read(`the run for period ${period}`, () => v.run(period));
  const pItems = pRun.then((run) => (run ? must("the run's items", () => v.items(period)) : ([] as Item[])));
  const pAgreements = pItems.then(async (items) => {
    const list = await limited(
      8,
      items.map((it) => () => read(`agreement ${it.agreement_id}`, () => v.agreement(it.agreement_id))),
    );
    return Object.fromEntries(items.map((it, i) => [it.agreement_id, list[i] ?? null])) as Record<number, Agreement | null>;
  });
  const pTransfers = Promise.all([pItems, pCompany]).then(async ([items, company]) => {
    const settled = items.filter((i) => i.status === ItemStatus.Settled);
    if (!company || !settled.length) return {} as Record<number, TransferEvidence>;
    const want = (t: Record<number, TransferEvidence>) => settled.every((i) => t[i.agreement_id]);
    const times = settled.map((i) => Number(i.settled_at));
    // The settlements' own ledgers first; the whole RPC window if that misses any.
    let transfers = await must("the run's events", async () => {
      const [from, to] = await ledgerWindow(r, Math.min(...times), Math.max(...times));
      return transfersFromEvents(await fetchSettlementEvents(r, vault, company.token, from, to), vault, company.token, period, items, "rpc");
    });
    if (!want(transfers)) {
      transfers = await must("the run's events", async () =>
        transfersFromEvents(await fetchSettlementEvents(r, vault, company.token), vault, company.token, period, items, "rpc"),
      );
    }
    if (saved && saved.vault === vault && saved.period === period) {
      const fromSaved = transfersFromEvents(saved.events, vault, company.token, period, items, "saved copy");
      for (const [id, ev] of Object.entries(fromSaved)) if (!transfers[Number(id)]) transfers[Number(id)] = ev;
    }
    return transfers;
  });
  const pAsset = pCompany.then(async (company) => {
    if (!company) return { symbol: "", decimals: 7 };
    const [symbol, decimals] = await Promise.all([
      read("the asset's symbol", () => r.view<string>(company.usdc, "symbol")),
      read("the asset's decimals", () => r.view(company.usdc, "decimals")),
    ]);
    return { symbol: symbol ?? "", decimals: decimals === null ? 7 : Number(decimals) };
  });

  // Report each check as soon as its inputs are in.
  if (onCheck) {
    void Promise.all([pCode, pCompany]).then(([[h, isC], company]) => emit({ vaultWasmHash: h, isCompany: isC, company }, [1])).catch(() => {});
    void Promise.all([pCode, pCompany, pToken, pVerifier])
      .then(([[h, isC], company, token, verifier]) => token && emit({ vaultWasmHash: h, isCompany: isC, company, token, verifier }, [2]))
      .catch(() => {});
    void Promise.all([pCode, pCompany, pToken, pVerifier, pRun, pItems, pAgreements])
      .then(([[h, isC], company, token, verifier, run, items, agreements]) => {
        if (token && run) emit({ vaultWasmHash: h, isCompany: isC, company, token, verifier, run, items, agreements }, [3, 4, 5, 7]);
      })
      .catch(() => {});
  }

  const [[vaultWasmHash, isCompany], company, token, verifier, run, items, agreements, transfers, asset] = await Promise.all([
    pCode,
    pCompany,
    pToken,
    pVerifier,
    pRun,
    pItems,
    pAgreements,
    pTransfers,
    pAsset,
  ]);
  const snapshot: Snapshot = {
    asset,
    vault,
    period,
    now: Math.floor(Date.now() / 1000),
    vaultWasmHash,
    isCompany,
    company,
    token: token ?? { wasmHash: null, verifier: null, auditor: null, underlying: null },
    verifier,
    run,
    items,
    agreements,
    transfers,
  };
  emit(snapshot, [6]);
  return snapshot;
}

/** `collectSnapshot` then `evaluate`: the same function the CLI and the web app run. Never throws for a read error. */
export async function verifyRun(
  r: Rpc,
  dep: Deployment,
  vault: string,
  period: number,
  saved?: SavedRun,
  onCheck?: OnCheck,
): Promise<VerificationReport> {
  try {
    return evaluate(await collectSnapshot(r, dep, vault, period, saved, onCheck), dep);
  } catch (e) {
    if (!(e instanceof CouldNotCheck)) throw e;
    return {
      result: "COULD_NOT_CHECK",
      label: "COULD_NOT_CHECK",
      message: `Stellar RPC did not answer when reading ${e.what}, so nothing was concluded. Try again in a minute.`,
      problem: { what: e.what, error: e.error },
      asset: { symbol: "", decimals: 7 },
      vault,
      period,
      company: null,
      run: null,
      checks: [],
      items: [],
    };
  }
}

/** "22,699 PTD": whole units with thousands separators, decimals only when present. */
export function formatAmount(units: bigint, asset: { symbol: string; decimals: number }): string {
  const neg = units < 0n;
  const v = neg ? -units : units;
  const base = 10n ** BigInt(asset.decimals);
  const whole = (v / base).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (v % base).toString().padStart(asset.decimals, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}${asset.symbol ? " " + asset.symbol : ""}`;
}

export type { Point };

/** Which known deployment created a vault: the one whose factory answers is_company = true. */
export type DeploymentChoice<D extends Deployment = Deployment> =
  | { kind: "known"; dep: D }
  | { kind: "unknown" }
  | { kind: "could_not_check"; what: string; error: string };

/**
 * Asks every known factory whether it created `vault`. Never accepts an
 * unknown factory: no `true` answer is "unknown". A factory that cannot be
 * read (after retries) makes the answer "could_not_check", never "unknown".
 */
export async function selectDeployment<D extends Deployment>(r: Rpc, deps: D[], vault: string): Promise<DeploymentChoice<D>> {
  const answers = await Promise.all(
    deps.map(async (dep) => {
      try {
        return { dep, is: (await read(`factory ${dep.contracts.factory}`, () => new FactoryClient(r, dep.contracts.factory).isCompany(vault))) === true };
      } catch (e) {
        if (e instanceof CouldNotCheck) return { dep, error: e };
        throw e;
      }
    }),
  );
  const hit = answers.find((a) => "is" in a && a.is);
  if (hit) return { kind: "known", dep: hit.dep };
  const failed = answers.find((a) => "error" in a) as { error: CouldNotCheck } | undefined;
  if (failed) return { kind: "could_not_check", what: failed.error.what, error: failed.error.error };
  return { kind: "unknown" };
}

/**
 * Verifies a run of any known deployment: picks the deployment by factory,
 * then runs the seven checks against it. A vault from no known factory is
 * checked against the first (default) deployment, so check 1 fails with
 * "not created by this project's current factory".
 */
export async function verifyAnyRun<D extends Deployment>(
  r: Rpc,
  deps: D[],
  vault: string,
  period: number,
  saved?: SavedRun,
  onCheck?: OnCheck,
): Promise<VerificationReport & { deployment: string | null }> {
  const choice = await selectDeployment(r, deps, vault);
  if (choice.kind === "could_not_check") {
    return {
      result: "COULD_NOT_CHECK",
      label: "COULD_NOT_CHECK",
      message: `Stellar RPC did not answer when reading ${choice.what}, so nothing was concluded. Try again in a minute.`,
      problem: { what: choice.what, error: choice.error },
      asset: { symbol: "", decimals: 7 },
      vault,
      period,
      company: null,
      run: null,
      checks: [],
      items: [],
      deployment: null,
    };
  }
  const dep = choice.kind === "known" ? choice.dep : deps[0]!;
  const report = await verifyRun(r, dep, vault, period, saved, onCheck);
  // Every known factory answered that it did not create this vault, so check 1 fails on confirmed answers.
  // A later read error (such as events older than RPC keeps) must not hide that as "could not check".
  if (choice.kind === "unknown" && report.result === "COULD_NOT_CHECK") {
    const checks: Check[] = Object.keys(CHECK_NAMES).map(Number).map((id) =>
      id === 1
        ? { id, name: CHECK_NAMES[1]!, status: "failed", detail: "not created by this project's current factory" }
        : { id, name: CHECK_NAMES[id]!, status: "not_checked", detail: "no known factory created this vault" },
    );
    return { ...report, result: "FAILED", label: "FAILED", message: undefined, problem: undefined, checks, deployment: null };
  }
  return { ...report, deployment: choice.kind === "known" ? dep.profile : null };
}
