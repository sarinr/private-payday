// Guest wallet state: temporary testnet wallets kept in sessionStorage, so
// they live in this tab only. Secrets never go into a URL or a log.
import { useSyncExternalStore } from "react";

export interface AgreementRecord {
  id: number;
  workerIndex: number;
  worker: string;
  /** Salary in the token's smallest unit, as a decimal string. Secret. */
  v: string;
  /** Blinding value r_a, hex. Secret. */
  rA: string;
  start: number;
}

export interface CompanyRecord {
  name: string;
  vault: string;
  /** Vault spending-key root, hex. Secret: losing it locks the escrow. */
  vaultRoot: string;
  /** Company auditor secret, hex. */
  auditorSecret: string;
  auditorId: number;
  backupDownloaded: boolean;
  /** The guest chose to go on without the vault key backup (test money only). */
  backupSkipped?: boolean;
  agreements: AgreementRecord[];
  period?: number;
  /** The vault's spendable opening after the last payment we made, as strings. */
  state?: { v: string; r: string };
}

export interface WorkerRecord {
  /** Stellar secret key. */
  secret: string;
  address: string;
  /** Confidential account root, hex. Secret. */
  root: string;
  registered: boolean;
}

export interface Wallets {
  mode: "guest";
  createdAt: string;
  /** The factory of the deployment these wallets were made with. Missing in wallets made before it was recorded. */
  factory?: string;
  employer: { secret: string; address: string };
  workers: WorkerRecord[];
  company?: CompanyRecord;
}

const KEY = "payday.guest.v1";
let memory: Wallets | null = null;
const listeners = new Set<() => void>();

function load(): Wallets | null {
  if (memory) return memory;
  try {
    const raw = sessionStorage.getItem(KEY);
    memory = raw ? (JSON.parse(raw) as Wallets) : null;
  } catch {
    memory = null;
  }
  return memory;
}

export function getWallets(): Wallets | null {
  return load();
}

export function setWallets(w: Wallets | null) {
  memory = w;
  if (!w) sessionStorage.removeItem(KEY);
  else sessionStorage.setItem(KEY, JSON.stringify(w));
  for (const l of listeners) l();
}

export function updateWallets(f: (w: Wallets) => void) {
  const w = load();
  if (!w) throw new Error("no wallets");
  const copy = structuredClone(w);
  f(copy);
  setWallets(copy);
}

export function useWallets(): Wallets | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => load(),
  );
}

/** Starts a file download in the browser. */
export function download(name: string, text: string, type = "application/json") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
