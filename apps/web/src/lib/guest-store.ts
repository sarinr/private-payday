// Guest-mode state that must outlive a tab component: running actions and
// their progress, the last problem per role, the chain state buttons depend
// on, and one lock per vault. Components only read it and start actions.
import { useSyncExternalStore } from "react";
import { VaultClient, fetchContractEvents, incomingPayments, withdrawableBalance, type IncomingPayment, type Item, type Run } from "@payday/core";
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { DEPLOYMENT } from "../config.ts";
import { getRpc } from "./rpc.ts";
import { explain, type Problem } from "./errors.ts";
import { getWallets } from "./session.ts";
import { workerKeys, workerOffers, type OfferView, type PayStatus } from "./actions.ts";

export type Role = "setup" | "employer" | "auditor" | `worker-${number}`;
/** Steps that change a vault's run: only one at a time per vault. */
const VAULT_STEPS = new Set(["open", "fund", "pay"]);

export interface Job {
  kind: string;
  label: string;
  step?: string;
  startedAt: number;
}

export interface EmployerChain {
  statuses: Record<number, number>;
  run: Run | null;
  items: Item[] | null;
}

export interface WorkerChain {
  offers: OfferView[];
  payments: IncomingPayment[];
  /** True when the decrypted events open the confidential balances on chain. */
  balanceOk: boolean | null;
  /** What the worker can withdraw now, when balanceOk. */
  withdrawable: bigint;
  /** Workers on the current run and whether each is paid; amounts stay hidden. */
  roster: { worker: string; paid: boolean }[];
  /** The worker's withdrawals, read from the token's events (public amounts), oldest first. */
  withdrawals: { amount: bigint; txHash: string }[];
}

interface State {
  jobs: Partial<Record<Role, Job>>;
  problems: Partial<Record<Role, Problem>>;
  /** Per-worker progress of "Pay everyone"; survives tab switches, not reloads. */
  pay: PayStatus[] | null;
  employer: EmployerChain | null;
  workers: Record<number, WorkerChain>;
}

let state: State = { jobs: {}, problems: {}, pay: null, employer: null, workers: {} };
const listeners = new Set<() => void>();
function set(f: (s: State) => State) {
  state = f(state);
  for (const l of listeners) l();
}

export function useGuest(): State {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

/** Forgets everything, for "Forget guest wallets". */
export function resetGuest() {
  set(() => ({ jobs: {}, problems: {}, pay: null, employer: null, workers: {} }));
}

export const vaultBusy = (s: State) => Object.values(s.jobs).some((j) => j && VAULT_STEPS.has(j.kind));

export interface Ctl {
  step(s: string): void;
  pay(rows: PayStatus[]): void;
}

/**
 * Runs one action for `role`. A role runs one action at a time; open, fund
 * and pay also take the vault's lock, here and in other tabs of this browser.
 * Returns false when the action could not start.
 */
export async function start(role: Role, kind: string, label: string, fn: (ctl: Ctl) => Promise<void>): Promise<boolean> {
  if (state.jobs[role]) return false;
  const lockVault = VAULT_STEPS.has(kind);
  if (lockVault && vaultBusy(state)) return false;
  set((s) => ({ ...s, jobs: { ...s.jobs, [role]: { kind, label, startedAt: Date.now() } }, problems: { ...s.problems, [role]: undefined } }));
  const ctl: Ctl = {
    step: (step) => set((s) => (s.jobs[role] ? { ...s, jobs: { ...s.jobs, [role]: { ...s.jobs[role]!, step } } } : s)),
    pay: (rows) => set((s) => ({ ...s, pay: rows })),
  };
  try {
    const vault = getWallets()?.company?.vault;
    const locks = (navigator as Navigator & { locks?: LockManager }).locks;
    if (lockVault && vault && locks) {
      await locks.request(`payday:${vault}`, { ifAvailable: true }, async (lock) => {
        if (!lock) throw new Error("another tab is already running a payroll step for this vault");
        await fn(ctl);
      });
    } else {
      await fn(ctl);
    }
    return true;
  } catch (e) {
    set((s) => ({ ...s, problems: { ...s.problems, [role]: explain(e) } }));
    return false;
  } finally {
    set((s) => ({ ...s, jobs: { ...s.jobs, [role]: undefined } }));
  }
}

export function clearProblem(role: Role) {
  set((s) => ({ ...s, problems: { ...s.problems, [role]: undefined } }));
}

/** Reads the employer's agreements, run and roster from chain. Buttons wait for it. */
export async function refreshEmployer(): Promise<void> {
  const co = getWallets()?.company;
  if (!co) return;
  try {
    const vc = new VaultClient(await getRpc(), co.vault);
    const list = await Promise.all(co.agreements.map(async (a) => [a.id, (await vc.agreement(a.id)).status] as const));
    const statuses = Object.fromEntries(list);
    let run: Run | null = null;
    let items: Item[] | null = null;
    if (co.period) {
      run = await vc.run(co.period).catch((e) => {
        if (/#15\)/.test(String(e))) return null;
        throw e;
      });
      items = run ? await vc.items(co.period) : null;
    }
    set((s) => ({ ...s, employer: { statuses, run, items } }));
  } catch (e) {
    set((s) => ({ ...s, problems: { ...s.problems, employer: explain(e) } }));
  }
}

/** Reads a worker's offers, payments and balance from chain. */
export async function refreshWorker(index: number): Promise<void> {
  const w = getWallets();
  const wk = w?.workers[index];
  const vault = w?.company?.vault;
  if (!wk) return;
  const role: Role = `worker-${index}`;
  try {
    const rpc = await getRpc();
    const offers = vault ? await workerOffers(rpc, vault, wk) : [];
    const events = await fetchContractEvents(rpc, [DEPLOYMENT.contracts.token]);
    const payments = incomingPayments(events, DEPLOYMENT.contracts.token, wk.address, workerKeys(wk).vk).filter((p) => !vault || p.from === vault);
    const period = w?.company?.period;
    const roster = vault && period ? ((await new VaultClient(rpc, vault).items(period).catch(() => [])) as Item[]).map((it) => ({ worker: it.worker, paid: it.status === 1 })) : [];
    const withdrawals = events.flatMap((e) => {
      if (e.contractId !== DEPLOYMENT.contracts.token) return [];
      const t = e.topics.map((x) => scValToNative(xdr.ScVal.fromXDR(x, "base64")));
      if (t[0] !== "withdraw" || t[1] !== wk.address) return [];
      const d = scValToNative(xdr.ScVal.fromXDR(e.data, "base64")) as { amount?: unknown };
      return [{ amount: BigInt(String(d.amount ?? 0)), txHash: e.txHash }];
    });
    const bal = wk.registered ? await withdrawableBalance(rpc, DEPLOYMENT.contracts.token, wk.address, workerKeys(wk), events).catch(() => null) : null;
    set((s) => ({ ...s, workers: { ...s.workers, [index]: { offers, payments, balanceOk: payments.length ? bal !== null : null, withdrawable: bal?.total ?? 0n, roster, withdrawals } } }));
  } catch (e) {
    set((s) => ({ ...s, problems: { ...s.problems, [role]: explain(e) } }));
  }
}
