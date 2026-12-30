// Creating hidden-amount keys from the connected wallet: one fixed message,
// signed twice and compared. Keys stay in this module's memory only.
import { confidentialAccount, pointBytes, type Rpc } from "@payday/core";
import { WalletKeys, keyMessage, sameBytes, signatureBytes } from "./keys.ts";
import { getConnection, isAway, messageSignedBy, onAway, onDisconnect, signMessageWith, signedByOther, type Connection } from "./wallet.ts";
import { read, write } from "./store.ts";

/** The connected account's keys, one set per token. */
let held: { address: string; keys: Map<string, WalletKeys> } | null = null;
const heldSubs = new Set<() => void>();
onDisconnect(() => forgetKeys());
onAway(() => forgetKeys());

export class KeysRefused extends Error {}

export function heldKeys(address: string, token: string): WalletKeys | null {
  return held?.address === address ? (held.keys.get(token) ?? null) : null;
}

export function forgetKeys() {
  held = null;
  heldSubs.forEach((s) => s());
}

/** Re-renders when keys are created or forgotten. */
export function onKeys(cb: () => void): () => void {
  heldSubs.add(cb);
  return () => heldSubs.delete(cb);
}

/** Whether this wallet already passed the two-signature check for this token (one approval from now on). */
export const keysChecked = (address: string, token: string) => read("local", `payday.keycheck.${address}.${token}`) === "same";

/**
 * Asks for the signature twice the first time; different signatures mean this wallet cannot be used.
 * A signature that is not the connected account's (SEP-53) is refused, unless its keys are the ones
 * this account already registered on the token.
 */
export async function createKeys(c: Connection, token: string, rpc: Rpc): Promise<WalletKeys> {
  const have = heldKeys(c.address, token);
  if (have) return have;
  const msg = keyMessage(token);
  // The first time, two signatures are compared: a wallet that signs the same
  // message differently cannot make the same keys again. Once a wallet passed,
  // the page remembers that fact (never the signature) and asks once.
  const checkedKey = `payday.keycheck.${c.address}.${token}`;
  const a = signatureBytes(await signMessageWith(c, msg));
  if (read("local", checkedKey) !== "same" && messageSignedBy(msg, a, c.address)) {
    const b = signatureBytes(await signMessageWith(c, msg));
    if (!sameBytes(a, b)) throw new KeysRefused("Your wallet gave two different signatures for the same message, so it cannot make the same keys again. Use another wallet or a temporary account.");
    write("local", checkedKey, "same");
  }
  const keys = await WalletKeys.from(a, token);
  if (!messageSignedBy(msg, a, c.address) && !(await registeredWith(rpc, token, c.address, keys))) throw signedByOther(c);
  hold(c.address, token, keys);
  return keys;
}

function hold(address: string, token: string, keys: WalletKeys) {
  // An account that was disconnected while its wallet was signing keeps nothing.
  const c = getConnection();
  if (c?.address !== address || isAway(c.status)) return;
  if (held?.address !== address) held = { address, keys: new Map() };
  held.keys.set(token, keys);
  heldSubs.forEach((s) => s());
}

/**
 * "Find my company": one key message for this token, then the only address the wallet's company can have.
 * The keys are kept only when the company exists, which also shows that this wallet always makes the same ones.
 */
export async function keysOfCompany(c: Connection, token: string, exists: (keys: WalletKeys) => Promise<string | null>): Promise<string | null> {
  const have = heldKeys(c.address, token);
  if (have) return exists(have);
  const msg = keyMessage(token);
  const sig = signatureBytes(await signMessageWith(c, msg));
  if (!messageSignedBy(msg, sig, c.address)) throw signedByOther(c);
  const keys = await WalletKeys.from(sig, token);
  const vault = await exists(keys);
  if (vault) {
    write("local", `payday.keycheck.${c.address}.${token}`, "same");
    hold(c.address, token, keys);
  }
  return vault;
}

async function registeredWith(rpc: Rpc, token: string, address: string, keys: WalletKeys): Promise<boolean> {
  const acct = await confidentialAccount(rpc, token, address).catch(() => null);
  return !!acct && Buffer.from(pointBytes(acct.spendingKey)).equals(Buffer.from(pointBytes((await keys.account()).Y)));
}

/** Stops if the account is already registered on the token with other keys: never registers over it. */
export async function checkExistingAccount(rpc: Rpc, token: string, address: string, keys: WalletKeys): Promise<"new" | "same"> {
  const acct = await confidentialAccount(rpc, token, address).catch(() => null);
  if (!acct) return "new";
  const mine = await keys.account();
  const same = Buffer.from(pointBytes(acct.spendingKey)).equals(Buffer.from(pointBytes(mine.Y)));
  if (!same) throw new KeysRefused("This account already has a private balance on this token, made with other keys. This page will not register over it. Use another account.");
  return "same";
}
