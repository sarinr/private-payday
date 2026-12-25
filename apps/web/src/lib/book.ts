// The payroll this tab works on (the "book"). With temporary accounts it
// lives in sessionStorage, keys included (test accounts, this tab only).
// With a wallet, nothing secret is stored: keys come from the wallet
// signature, and salaries are kept encrypted with a key from that signature.
import { useSyncExternalStore } from "react";

export interface Party {
  address: string;
  /** Temporary accounts only. */
  secret?: string;
}

export interface TempWorker extends Party {
  /** Confidential account root, hex. Temporary accounts only. */
  root: string;
  /** Own auditor secret, hex. Temporary accounts only. */
  auditor: string;
  joined: boolean;
}

export interface Member {
  /** Shown to the employer only; never on chain. */
  name: string;
  /** Random invite id, hex (wallet payrolls). */
  invite?: string;
  /** The worker account, once joined and confirmed. */
  worker?: string;
  /** Agreement id, once offered. */
  agreementId?: number;
  /** Salary, base units, decimal string. Secret. Temporary accounts: stored; wallets: memory and encrypted store only. */
  v?: string;
  /** Blinding value r_a, hex. Secret, as `v`. */
  rA?: string;
}

export interface ActivityRow {
  what: string;
  by: string;
  hash: string;
  ok: boolean;
  at: number;
}

export interface Book {
  version: 2;
  mode: "temp" | "wallet";
  task: "pay" | "paid";
  /** The factory this payroll was made with. */
  factory: string;
  employer: Party;
  workers: TempWorker[];
  /** The page's fee account: uploads, checks, delivery and payday need no one's permission. */
  fee?: Party;
  company?: { name: string; vault: string; vaultRoot?: string; auditorSecret?: string; auditorId: number; createdTx?: string };
  team: Member[];
  period?: number;
  payBy?: number;
  /** Prepared payments (public once uploaded): base64 transfer data and hex delta, in plan order. */
  plan?: { ids: number[]; data: string[]; deltas: string[] };
  /** The employer cleared the employer and vault keys ("Go offline"). */
  offline?: boolean;
  funding?: { source: "stellar" | number; fast?: boolean; burnTx?: string; mintTx?: string };
  /** "Get paid" demo company whose visitor is a temporary account this page made. */
  visitor?: "temp";
  activity: ActivityRow[];
}

const KEY = "payday.book.v2";
let mem: Book | null = null;
let loaded = false;
const subs = new Set<() => void>();

function load(): Book | null {
  if (loaded) return mem;
  loaded = true;
  try {
    const raw = sessionStorage.getItem(KEY);
    mem = raw ? (JSON.parse(raw) as Book) : null;
  } catch {
    mem = null;
  }
  return mem;
}

/** What is written to sessionStorage: with a wallet, salaries and blinding values are left out. */
function persistable(b: Book): Book {
  // Temporary accounts, and the demo company this page runs, keep their test secrets in this tab.
  if (b.mode === "temp" || b.employer.secret) return b;
  return { ...b, team: b.team.map(({ v: _v, rA: _r, ...m }) => m) };
}

export function getBook(): Book | null {
  return load();
}

export function setBook(b: Book | null) {
  mem = b;
  loaded = true;
  if (!b) sessionStorage.removeItem(KEY);
  else sessionStorage.setItem(KEY, JSON.stringify(persistable(b)));
  // A wallet employer's names and invites outlive the tab (no salaries, no keys).
  if (b?.mode === "wallet" && !b.employer.secret && b.company) {
    localStorage.setItem(`payday.team.${b.company.vault}`, JSON.stringify(b.team.map(({ name, invite, worker, agreementId }) => ({ name, invite, worker, agreementId }))));
  }
  for (const s of subs) s();
}

export function updateBook(f: (b: Book) => void) {
  const b = load();
  if (!b) throw new Error("no payroll in this tab");
  const c = structuredClone(b);
  f(c);
  setBook(c);
}

export function useBook(): Book | null {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => load(),
  );
}

export function logActivity(what: string, by: string, hash: string, ok = true) {
  updateBook((b) => {
    if (!b.activity.some((a) => a.hash === hash && a.what === what)) b.activity.unshift({ what, by, hash, ok, at: Math.floor(Date.now() / 1000) });
  });
}

/** Names and invites a wallet employer kept in this browser for a vault. */
export function savedTeam(vault: string): Member[] {
  try {
    return JSON.parse(localStorage.getItem(`payday.team.${vault}`) ?? "[]") as Member[];
  } catch {
    return [];
  }
}
