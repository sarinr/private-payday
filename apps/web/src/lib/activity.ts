// Activity: the transactions this browser sent for a vault, kept per vault
// and account, with or without a payroll book (employers, invited workers and
// temporary accounts alike). Writing a row never throws: it runs after a
// confirmed transaction and must not turn it into a failure.
import { useSyncExternalStore } from "react";
import { readJson, write } from "./store.ts";

export interface ActivityRow {
  what: string;
  by: string;
  hash: string;
  ok: boolean;
  at: number;
  /** The account that signed. */
  account: string;
}

const key = (vault: string) => `payday.activity.v1.${vault}`;
const subs = new Set<() => void>();
const cache = new Map<string, ActivityRow[]>();

function rows(vault: string): ActivityRow[] {
  if (!cache.has(vault)) cache.set(vault, readJson<ActivityRow[]>("local", key(vault)) ?? []);
  return cache.get(vault)!;
}

export function logActivity(vault: string | undefined, account: string, what: string, by: string, hash: string, ok = true): void {
  try {
    if (!vault || !hash) return;
    const cur = rows(vault);
    if (cur.some((a) => a.hash === hash && a.what === what)) return;
    const next = [{ what, by, hash, ok, at: Math.floor(Date.now() / 1000), account }, ...cur].slice(0, 200);
    cache.set(vault, next);
    write("local", key(vault), JSON.stringify(next));
    for (const s of subs) s();
  } catch {
    /* activity is a record, never a reason to fail */
  }
}

/** Rows for a vault, newest first; only those signed by `accounts` when given. */
export function useActivity(vault: string | undefined, accounts?: string[]): ActivityRow[] {
  const all = useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => (vault ? rows(vault) : EMPTY),
  );
  return accounts ? all.filter((r) => accounts.includes(r.account)) : all;
}
const EMPTY: ActivityRow[] = [];

export function activityRows(vault: string): ActivityRow[] {
  return rows(vault);
}
