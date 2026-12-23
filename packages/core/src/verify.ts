// Public verification. `collectSnapshot` reads everything from Stellar RPC;
// check 6 may fall back to a saved copy of the run's events. `evaluate` is
// pure, so its verdicts are testable.
import { scValToNative, xdr, type rpc } from "@stellar/stellar-sdk";
import { checkFunding, checkMatch, fromBytes, hex, isIdentityPoint, pointFrom, sumPoints, type Point } from "./curve.ts";
import { Rpc, sc } from "./chain.ts";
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

export interface VerificationReport {
  result: "VERIFIED" | "INCOMPLETE" | "FAILED";
  /** The run's money: symbol and decimals read from the underlying token. */
  asset: { symbol: string; decimals: number };
  /** "VERIFIED", "VERIFIED (6 of 7 checks)", "INCOMPLETE" or "FAILED". */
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
  company: Company;
  token: { wasmHash: string | null; verifier: unknown; auditor: unknown; underlying: unknown };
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

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

const eqBytes = (a?: Uint8Array | null, b?: Uint8Array | null) => !!a && !!b && hex(a) === hex(b);
const isFundedStatus = (s: number) => s === RunStatus.Funded || s === RunStatus.Settled || s === RunStatus.ClosedIncomplete;

/** The seven checks and the verdict for a snapshot. Pure. */
export function evaluate(s: Snapshot, dep: Deployment): VerificationReport {
  const checks: Check[] = [];
  const push = (id: number, name: string, status: CheckStatus, detail: string, source?: Source) =>
    checks.push({ id, name, status, detail, ...(source ? { source } : {}) });
  const run = s.run;

  // 1. Reviewed code, made by our factory.
  {
    const codeOk = s.vaultWasmHash === dep.wasm_hashes.payday_vault;
    const why = [
      codeOk ? "vault code matches the published hash" : `vault code ${s.vaultWasmHash ?? "unknown"} is not the published ${dep.wasm_hashes.payday_vault}`,
      s.isCompany ? "created by the published factory" : "not created by the published factory",
    ];
    push(1, "Vault runs the reviewed code", codeOk && s.isCompany ? "passed" : "failed", why.join("; "));
  }

  // 2. Proofs are checked by the right contracts.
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
    push(2, "Token, verifier and verification keys match the deployment", problems.length ? "failed" : "passed",
      problems.length ? problems.join("; ") : "token, verifier, six verification keys; no one can change them");
  }

  if (!run) {
    for (const [id, name] of [[3, "Every worker signed"], [4, "Fully funded"], [5, "Paid equals agreed"], [6, "Money really moved"], [7, "Complete"]] as const) {
      push(id, name, "failed", `no run for period ${s.period}`);
    }
    return finish(s, checks, [], dep);
  }

  // 3. Every roster agreement was accepted by its worker.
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

  // 4. Fully funded, nobody left out of the sum.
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
      push(4, "Fully funded", ok ? "passed" : "failed", ok ? "escrow equals the sum of the hidden salaries" : "total and r_sum do not open the commitment sum");
    }
  }

  // 5. Paid equals agreed, for every settled or reclaimed item.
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

  // 6. Money really moved: a token transfer vault → worker in the settling transaction.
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

  // 7. Complete.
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
  const delay = Number(s.company.reclaim_delay_secs);
  const run = s.run;
  return {
    result,
    label,
    asset: s.asset ?? { symbol: "", decimals: 7 },
    vault: s.vault,
    period: s.period,
    company: {
      name: s.company.name,
      employer: s.company.employer,
      reclaimDelaySecs: delay,
      reclaimDelayNote: delay === DEMO_RECLAIM_DELAY_SECS ? "demo setting" : "",
    },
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

// ---------------------------------------------------------------------------
// Collection
// ---------------------------------------------------------------------------

/** One contract event, portable: topics and data as base64 XDR. */
export interface SavedEvent {
  txHash: string;
  ledger: number;
  contractId: string;
  topics: string[];
  data: string;
}

/** A saved copy of a run's events, committed with official demo runs. */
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
export async function fetchRunEvents(r: Rpc, vault: string, token: string, startLedger?: number): Promise<SavedEvent[]> {
  try {
    return await fetchEventsFrom(r, vault, token, startLedger);
  } catch (e) {
    // RPC prunes its oldest ledgers continuously; a start that fell out of the
    // window between reading it and asking is refused. Re-read and retry once.
    if (!/startLedger must be within/i.test(String((e as Error)?.message ?? e))) throw e;
    return fetchEventsFrom(r, vault, token, startLedger);
  }
}

/** Ledgers kept between the start and RPC's oldest ledger, so the start is not pruned mid-request. */
const WINDOW_MARGIN = 120;

async function fetchEventsFrom(r: Rpc, vault: string, token: string, startLedger?: number): Promise<SavedEvent[]> {
  const health = (await r.server.getHealth()) as { oldestLedger?: number; latestLedger?: number };
  const oldest = Number(health.oldestLedger ?? 0) + WINDOW_MARGIN;
  const start = Math.max(startLedger ?? oldest, oldest);
  const out: SavedEvent[] = [];
  const filters = [{ type: "contract" as const, contractIds: [vault, token] }];
  let cursor: string | undefined;
  for (let page = 0; page < 500; page++) {
    const res = cursor
      ? await r.server.getEvents({ cursor, filters, limit: 200 })
      : await r.server.getEvents({ startLedger: start, filters, limit: 200 });
    for (const e of res.events) {
      out.push({ txHash: e.txHash, ledger: e.ledger, contractId: eventContractId(e), topics: e.topic.map(scB64), data: scB64(e.value) });
    }
    const next = res.cursor;
    const reached = cursorLedger(next) >= Number(res.latestLedger) - 1;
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

async function sha256Hex(b: Uint8Array): Promise<string> {
  const d = await globalThis.crypto.subtle.digest("SHA-256", b as unknown as ArrayBuffer);
  return hex(new Uint8Array(d));
}

/** Reads everything verification needs from Stellar RPC; check 6 may use `saved`. */
export async function collectSnapshot(r: Rpc, dep: Deployment, vault: string, period: number, saved?: SavedRun): Promise<Snapshot> {
  const v = new VaultClient(r, vault);
  const f = new FactoryClient(r, dep.contracts.factory);
  const [vaultWasmHash, isCompany, company] = await Promise.all([r.contractWasmHash(vault), f.isCompany(vault), v.company()]);

  const tokenStore = await r.instanceStorage(company.token);
  const token = {
    wasmHash: await r.contractWasmHash(company.token),
    verifier: tokenStore.get('["Verifier"]'),
    auditor: tokenStore.get('["Auditor"]'),
    underlying: tokenStore.get('["UnderlyingAsset"]'),
  };
  const verifierId = String(token.verifier ?? dep.contracts.verifier);
  const vkSha256: Record<string, string | null> = {};
  for (const [name, id] of Object.entries(CIRCUIT_IDS)) {
    try {
      vkSha256[name] = await sha256Hex(await r.view<Uint8Array>(verifierId, "get_verification_key", [sc.u32(id)]));
    } catch {
      vkSha256[name] = null;
    }
  }
  const verifier = {
    wasmHash: await r.contractWasmHash(verifierId),
    admin: await r.view(verifierId, "get_admin"),
    managerCount: Number(await r.view(verifierId, "get_role_member_count", [sc.sym("manager")])),
    vkSha256,
  };

  let run: Run | null = null;
  try {
    run = await v.run(period);
  } catch {
    run = null;
  }
  const items = run ? await v.items(period) : [];
  const agreements: Record<number, Agreement | null> = {};
  for (const it of items) {
    try {
      agreements[it.agreement_id] = await v.agreement(it.agreement_id);
    } catch {
      agreements[it.agreement_id] = null;
    }
  }

  let transfers: Record<number, TransferEvidence> = {};
  if (items.some((i) => i.status === ItemStatus.Settled)) {
    try {
      transfers = transfersFromEvents(await fetchRunEvents(r, vault, company.token), vault, company.token, period, items, "rpc");
    } catch {
      transfers = {};
    }
    if (saved && saved.vault === vault && saved.period === period) {
      const fromSaved = transfersFromEvents(saved.events, vault, company.token, period, items, "saved copy");
      for (const [id, ev] of Object.entries(fromSaved)) {
        if (!transfers[Number(id)]) transfers[Number(id)] = ev;
      }
    }
  }

  let asset = { symbol: "", decimals: 7 };
  try {
    asset = { symbol: await r.view<string>(company.usdc, "symbol"), decimals: Number(await r.view(company.usdc, "decimals")) };
  } catch {
    // Not a SEP-41 token with metadata: show the bare amount.
  }

  return {
    asset,
    vault,
    period,
    now: Math.floor(Date.now() / 1000),
    vaultWasmHash,
    isCompany,
    company,
    token,
    verifier,
    run,
    items,
    agreements,
    transfers,
  };
}

/** `collectSnapshot` then `evaluate`: the same function the CLI and the web app run. */
export async function verifyRun(r: Rpc, dep: Deployment, vault: string, period: number, saved?: SavedRun): Promise<VerificationReport> {
  return evaluate(await collectSnapshot(r, dep, vault, period, saved), dep);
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
