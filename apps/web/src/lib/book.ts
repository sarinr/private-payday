// The payroll this tab works on (the "book"). With temporary accounts it
// lives in sessionStorage, keys included (test accounts, this tab only).
// With a wallet, nothing secret is stored: keys come from the wallet
// signature, and salaries are kept encrypted with a key from that signature.
import { useSyncExternalStore } from "react";
import { read, readJson, remove, write } from "./store.ts";
import { onDisconnect } from "./wallet.ts";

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
  funding?: { source: "stellar" | number; fast?: boolean; burning?: { account: string; nonce: number; fromBlock: number }; burnTx?: string; mintTx?: string };
  /** "Get paid" demo company whose visitor is a temporary account this page made. */
  visitor?: "temp";
  /** A company being created (temporary keys): salt and keys kept first, so a reload finds it. */
  pendingCompany?: { name: string; salt: string; vaultRoot: string; auditorSecret: string };
  /** The invite id temporary workers join with (hex), kept so a reload reuses it. */
  invite?: string;
  /** Temporary accounts: the month whose payday is prepared right after the money is locked. */
  autoPrepare?: number;
  /** Months this payroll opened, oldest first (for the month menu). */
  months?: number[];
  /** Temporary accounts: the vault's kept opening (JSON), so later months work after RPC drops old events. */
  vaultKept?: string;
  /** "Get paid": the demo company's stage, so a reload continues it. */
  demo?: { done?: boolean };
  /** Unused since 0.2 activity moved to its own store; kept so older tabs still load. */
  activity?: unknown[];
}

const KEY = "payday.book.v2";
let mem: Book | null = null;
let loaded = false;
const subs = new Set<() => void>();

function load(): Book | null {
  if (loaded) return mem;
  loaded = true;
  mem = readJson<Book>("session", KEY);
  return mem;
}

/** What is written to sessionStorage: with a wallet, salaries and blinding values are left out. */
function persistable(b: Book): Book {
  // Temporary accounts, and the demo company this page runs, keep their test secrets in this tab.
  if (b.mode === "temp" || b.employer.secret) return b;
  return { ...b, vaultKept: undefined, team: b.team.map(({ v: _v, rA: _r, ...m }) => m) };
}

export function getBook(): Book | null {
  return load();
}

/** Saves a wallet employer's salaries, encrypted, when the wallet's keys are in memory. */
let salarySaver: ((b: Book) => void) | null = null;
export function setSalarySaver(f: ((b: Book) => void) | null) {
  salarySaver = f;
}

/** Never throws: storage that is blocked or full keeps the payroll in this page's memory. */
export function setBook(b: Book | null) {
  mem = b;
  loaded = true;
  if (!b) remove("session", KEY);
  else write("session", KEY, JSON.stringify(persistable(b)));
  // A wallet employer's names and invites outlive the tab (no salaries, no keys).
  if (b?.mode === "wallet" && !b.employer.secret && b.company) {
    write("local", `payday.team.${b.company.vault}`, JSON.stringify(b.team.map(({ name, invite, worker, agreementId }) => ({ name, invite, worker, agreementId }))));
    try {
      salarySaver?.(b);
    } catch {
      /* the salaries can be typed again */
    }
  }
  for (const s of subs) s();
}

/** Changes the payroll in this tab. Without one (an invited worker), it does nothing. */
export function updateBook(f: (b: Book) => void) {
  const b = load();
  if (!b) return;
  const c = structuredClone(b);
  f(c);
  setBook(c);
}

// Disconnecting a wallet clears its payroll from this tab (names and invites stay saved per vault).
onDisconnect(() => {
  if (load()?.mode === "wallet") setBook(null);
});

export function useBook(): Book | null {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => load(),
  );
}

/** Names and invites a wallet employer kept in this browser for a vault. */
export function savedTeam(vault: string): Member[] {
  return readJson<Member[]>("local", `payday.team.${vault}`) ?? [];
}

export { read };
