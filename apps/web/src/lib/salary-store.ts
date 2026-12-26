// A wallet employer's salaries, kept in this browser encrypted with a key
// from their wallet signature (AES-GCM). Without the wallet's signature the
// stored text opens nothing. Never stored in plaintext.
import type { WalletKeys } from "./keys.ts";
import { read, write } from "./store.ts";

export type Salaries = Record<string, { v: string; rA: string }>;
const key = (vault: string) => `payday.salaries.v1.${vault}`;
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function saveSalaries(keys: WalletKeys, vault: string, s: Salaries): Promise<void> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keys.storeKey(vault), new TextEncoder().encode(JSON.stringify(s))));
  write("local", key(vault), `${b64(iv)}.${b64(ct)}`);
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
