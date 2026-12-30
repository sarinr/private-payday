// Balances and vault states kept for later visits. Wallets: localStorage, AES-GCM with a key from the
// wallet signature. Temporary accounts: this tab only. Never sent anywhere.
import type { WalletKeys } from "./keys.ts";
import { read, write } from "./store.ts";

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** JSON that keeps bigints. */
export const toJson = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? { $b: x.toString(16) } : x));
export const fromJson = <T>(s: string): T => JSON.parse(s, (_k, x) => (x && typeof x === "object" && typeof x.$b === "string" ? BigInt(`0x${x.$b}`) : x)) as T;

export async function sealWith(key: CryptoKey, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(toJson(value))));
  // In pieces: a long list of payments is more than one call takes as arguments.
  let bin = "";
  for (let i = 0; i < ct.length; i += 8192) bin += String.fromCharCode(...ct.subarray(i, i + 8192));
  return `${b64(iv)}.${btoa(bin)}`;
}

/** The value, or null when the key is not the one it was sealed with. */
export async function openWith<T>(key: CryptoKey, text: string): Promise<T | null> {
  try {
    const [iv, ct] = text.split(".");
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv!) }, key, unb64(ct!));
    return fromJson<T>(new TextDecoder().decode(pt));
  } catch {
    return null;
  }
}

export const seal = async (keys: WalletKeys, label: string, value: unknown) => sealWith(await keys.storeKey(label), value);
export const unseal = async <T>(keys: WalletKeys, label: string, text: string) => openWith<T>(await keys.storeKey(label), text);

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
