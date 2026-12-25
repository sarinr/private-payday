// Creating hidden-amount keys from the connected wallet: one fixed message,
// signed twice and compared. Keys stay in this module's memory only.
import { confidentialAccount, pointBytes, type Rpc } from "@payday/core";
import { WalletKeys, keyMessage, sameBytes, signatureBytes } from "./keys.ts";
import { signMessageWith, type Connection } from "./wallet.ts";

let held: { address: string; token: string; keys: WalletKeys } | null = null;

export class KeysRefused extends Error {}

export function heldKeys(address: string, token: string): WalletKeys | null {
  return held && held.address === address && held.token === token ? held.keys : null;
}

export function forgetKeys() {
  held = null;
}

/** Asks for the signature twice the first time; different signatures mean this wallet cannot be used. */
export async function createKeys(c: Connection, token: string): Promise<WalletKeys> {
  const have = heldKeys(c.address, token);
  if (have) return have;
  const msg = keyMessage(token);
  // The first time, two signatures are compared: a wallet that signs the same
  // message differently cannot make the same keys again. Once a wallet passed,
  // the page remembers that fact (never the signature) and asks once.
  const checkedKey = `payday.keycheck.${c.address}.${token}`;
  const a = signatureBytes(await signMessageWith(c, msg));
  if (localStorage.getItem(checkedKey) !== "same") {
    const b = signatureBytes(await signMessageWith(c, msg));
    if (!sameBytes(a, b)) throw new KeysRefused("Your wallet gave two different signatures for the same message, so it cannot make the same keys again. Use another wallet or a temporary account.");
    localStorage.setItem(checkedKey, "same");
  }
  const keys = await WalletKeys.from(a, token);
  held = { address: c.address, token, keys };
  return keys;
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
