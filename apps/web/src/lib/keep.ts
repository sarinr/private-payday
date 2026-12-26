// What the page keeps for later visits: balances and vault states (values and
// blinding values). For a wallet, in localStorage, encrypted (AES-GCM) with a
// key from the wallet signature; for temporary accounts, in this tab only,
// like their test keys. Never sent anywhere.
import type { WalletKeys } from "./keys.ts";
import { read, write } from "./store.ts";

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** JSON that keeps bigints. */
export const toJson = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? { $b: x.toString(16) } : x));
export const fromJson = <T>(s: string): T => JSON.parse(s, (_k, x) => (x && typeof x === "object" && typeof x.$b === "string" ? BigInt(`0x${x.$b}`) : x)) as T;

export async function seal(keys: WalletKeys, label: string, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keys.storeKey(label), new TextEncoder().encode(toJson(value))));
  return `${b64(iv)}.${b64(ct)}`;
}

export async function unseal<T>(keys: WalletKeys, label: string, text: string): Promise<T | null> {
  try {
    const [iv, ct] = text.split(".");
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv!) }, await keys.storeKey(label), unb64(ct!));
    return fromJson<T>(new TextDecoder().decode(pt));
  } catch {
    return null;
  }
}

const slot = (label: string) => `payday.keep.v1.${label}`;

export async function keepPut(label: string, value: unknown, keys?: WalletKeys | null): Promise<void> {
  try {
    if (keys) write("local", slot(label), await seal(keys, label, value));
    else write("session", slot(label), toJson(value));
  } catch {
    /* kept for this read only */
  }
}

export async function keepGet<T>(label: string, keys?: WalletKeys | null): Promise<T | null> {
  try {
    if (keys) {
      const t = read("local", slot(label));
      return t ? unseal<T>(keys, label, t) : null;
    }
    const t = read("session", slot(label));
    return t ? fromJson<T>(t) : null;
  } catch {
    return null;
  }
}
