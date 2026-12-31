// The payroll this tab works on. Temporary accounts: sessionStorage, test keys included. Wallets: nothing
// secret is stored; salaries are kept encrypted with a key from the wallet signature.
import { useSyncExternalStore } from "react";
import { currentArea } from "./area.ts";
import { keysWith, read, readJson, remove, write } from "./store.ts";
import { getConnection, onDisconnect } from "./wallet.ts";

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
  /** Shown to the employer only; never on chain. Empty for a worker found on chain. */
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
  plan?: { ids: number[]; data: string[]; deltas: string[]; signed?: { hash: string; until: number; period: number } };
  /** The employer cleared the employer and vault keys ("Go offline"). */
  offline?: boolean;
  /**
   * A cross-chain transfer. `month`: the one it pays for; `burning`: what tells the burn apart after a reload;
   * `burned`: the burn was seen on its chain. Transfers started with v0.3.0 have no month, amount or `burned`.
   */
  funding?: { source: "stellar" | number; fast?: boolean; month?: number; burning?: { account: string; nonce: number; fromBlock: number; amount?: string }; burnTx?: string; burned?: boolean; mintTx?: string };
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
  /** A later month whose team the employer confirmed (Continue on the Team step). */
  teamReady?: number;
  /** Temporary accounts: the vault's kept opening (JSON), so later months work after RPC drops old events. */
  vaultKept?: string;
  /** The demo is finished: "Get paid" when its company has paid; a payroll with temporary accounts when `month` closed. */
  demo?: { done?: boolean; month?: number };
}

/** The demo has one payroll; the wallet area one per account and factory, and a note of which is open. */
const DEMO = "payday.book.v2";
const WALLET = "payday.wbook.v1.";
const slotOf = (address: string, factory: string) => `${WALLET}${address}.${factory}`;
const openOf = (address: string) => `${WALLET}open.${address}`;
let mem: Book | null = null;
let memSlot: string | null | undefined;
const subs = new Set<() => void>();

/** Before the demo moved to its own area, a wallet employer's payroll was kept in the demo's slot. */
export function moveWalletBook(): void {
  const b = readJson<Book>("session", DEMO);
  if (b?.mode !== "wallet" || b.employer.secret) return;
  write("session", slotOf(b.employer.address, b.factory), JSON.stringify(b));
  write("session", openOf(b.employer.address), b.factory);
  remove("session", DEMO);
}
moveWalletBook();

function slot(): string | null {
  if (currentArea() === "demo") return DEMO;
  const address = getConnection()?.address;
  const factory = address && read("session", openOf(address));
  return factory ? slotOf(address, factory) : null;
}

function load(): Book | null {
  if (leaving) return mem;
  const s = slot();
  if (s !== memSlot) {
    memSlot = s;
    mem = s ? readJson<Book>("session", s) : null;
  }
  return mem;
}

export const demoOpen = () => !!read("session", DEMO);

let leaving = false;
/**
 * Opens another company on the next page load. Until then nothing is written, so a step still running
 * can't reach the other company's payroll.
 */
export function openCompany(address: string, factory: string, fresh?: Book) {
  load();
  leaving = true;
  if (fresh && !read("session", slotOf(address, factory))) write("session", slotOf(address, factory), JSON.stringify(persistable(fresh)));
  write("session", openOf(address), factory);
}
export function newPageLoad() {
  leaving = false;
  memSlot = undefined;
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
  if (leaving) return;
  if (currentArea() === "wallet") {
    const address = getConnection()?.address;
    // A late step of an account that is no longer connected.
    if (b && b.employer.address !== address) return;
    if (b && address) write("session", openOf(address), b.factory);
  }
  const s = slot();
  mem = b;
  memSlot = s;
  if (s && b) write("session", s, JSON.stringify(persistable(b)));
  else if (s) remove("session", s);
  if (!b && currentArea() === "wallet") memSlot = undefined;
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

// Disconnecting or switching account clears the wallet's payrolls from this tab, also a demo company that
// was paying the wallet (names and invites stay saved per vault).
onDisconnect(() => {
  for (const k of keysWith("session", WALLET)) remove("session", k);
  if (readJson<Book>("session", DEMO)?.mode === "wallet" && readJson<Book>("session", DEMO)?.visitor !== "temp") remove("session", DEMO);
  memSlot = undefined;
  mem = null;
  salarySaver = null;
  for (const s of subs) s();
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
