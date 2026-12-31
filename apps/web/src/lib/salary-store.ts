// A wallet employer's salaries, kept in this browser with AES-GCM under a key from their wallet
// signature. Never stored in plaintext.
import { useSyncExternalStore } from "react";
import type { WalletKeys } from "./keys.ts";
import { read, write } from "./store.ts";

export type Salaries = Record<string, { v: string; rA: string }>;
const key = (vault: string) => `payday.salaries.v1.${vault}`;
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

let unsaved = false;
const subs = new Set<() => void>();
/** True when the browser could not keep the last change: the salaries are gone after this page. */
export const useSalariesUnsaved = () =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => unsaved,
  );

/** Never throws; whether they were kept is shown beside "Download backup". */
export async function saveSalaries(keys: WalletKeys, vault: string, s: Salaries): Promise<boolean> {
  const ok = await put(keys, vault, s).catch(() => false);
  if (unsaved === ok) {
    unsaved = !ok;
    for (const cb of subs) cb();
  }
  return ok;
}

async function put(keys: WalletKeys, vault: string, s: Salaries): Promise<boolean> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keys.storeKey(vault), new TextEncoder().encode(JSON.stringify(s))));
  return write("local", key(vault), `${b64(iv)}.${b64(ct)}`);
}

export async function loadSalaries(keys: WalletKeys, vault: string): Promise<Salaries> {
  const raw = read("local", key(vault));
  if (!raw) return {};
  try {
    const [iv, ct] = raw.split(".");
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv!) }, await keys.storeKey(vault), unb64(ct!));
    return JSON.parse(new TextDecoder().decode(pt)) as Salaries;
  } catch {
    return {};
  }
}
