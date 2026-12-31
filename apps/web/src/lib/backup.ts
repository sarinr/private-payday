// Reading a backup file. Nothing in it is trusted: the account, the label and every field are checked before
// anything is saved, and a file with a field this page does not know is refused.
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import type { SavedAccountState } from "@payday/core";
import type { Book, Member } from "./book.ts";
import type { VaultKept } from "./engine.ts";
import { fromJson, unseal } from "./keep.ts";
import type { WalletKeys } from "./keys.ts";
import { NETWORK_PASSPHRASE } from "./wallet.ts";

export class BackupRefused extends Error {}

type Is = (x: unknown) => boolean;
const str = (max: number): Is => (x) => typeof x === "string" && x.length <= max;
const text = str(200);
const hexOf = (min: number, max = min): Is => (x) => typeof x === "string" && x.length >= min && x.length <= max && /^[0-9a-f]*$/.test(x);
const scalar = hexOf(1, 64);
const whole: Is = (x) => Number.isSafeInteger(x) && (x as number) >= 0;
const flag: Is = (x) => typeof x === "boolean";
const units: Is = (x) => typeof x === "bigint" && x >= 0n;
const signedUnits: Is = (x) => typeof x === "bigint";
const oneOf = (...v: unknown[]): Is => (x) => v.includes(x);
const account: Is = (x) => typeof x === "string" && StrKey.isValidEd25519PublicKey(x);
const contract: Is = (x) => typeof x === "string" && StrKey.isValidContract(x);
const secret: Is = (x) => typeof x === "string" && StrKey.isValidEd25519SecretSeed(x);
const list = (is: Is, max = 5000): Is => (x) => Array.isArray(x) && x.length <= max && x.every(is);
const or = (...is: Is[]): Is => (x) => is.some((i) => i(x));
/** Exactly these fields; `more` may be missing. */
const only = (must: Record<string, Is>, more: Record<string, Is> = {}): Is => (x) => {
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const o = x as Record<string, unknown>;
  return Object.keys(must).every((k) => k in o) && Object.entries(o).every(([k, v]) => (Object.hasOwn(must, k) ? must[k]!(v) : Object.hasOwn(more, k) && more[k]!(v)));
};
const keyOf = (x: { address: string; secret?: string }) => !x.secret || Keypair.fromSecret(x.secret).publicKey() === x.address;

const opening = only({ v: units, r: units });
const payRow = only({ hash: text, kind: oneOf("received", "sent", "withdrawn", "deposited"), amount: signedUnits, ledger: whole }, { other: text, month: whole });
const pay = only({ state: only({ spendable: opening, receiving: opening, ledger: whole }), rows: list(payRow) });
const joiner = only({ vault: contract, secret, address: account, root: scalar, auditor: scalar, joined: flag });
const member = only({ name: text }, { invite: hexOf(64), worker: account, agreementId: whole, v: (x) => typeof x === "string" && /^\d{1,40}$/.test(x), rA: scalar });
const vaultKept = only({ saved: or(oneOf(null), only({ state: opening, ledger: whole }, { receiving: opening })) }, { afterPlan: opening });
const party = only({ address: account }, { secret });
const plan = only({ ids: list(whole, 25), data: list(str(60_000), 25), deltas: list(scalar, 25) }, { signed: only({ hash: text, until: whole, period: whole }) });
const funding = only(
  { source: or(oneOf("stellar"), whole) },
  { fast: flag, month: whole, burning: only({ account: text, nonce: whole, fromBlock: whole }, { amount: text }), burnTx: text, burned: flag, mintTx: text },
);
const book = only(
  {
    version: oneOf(2), mode: oneOf("temp", "wallet"), task: oneOf("pay", "paid"), factory: contract, employer: party,
    workers: list(only({ address: account, secret, root: scalar, auditor: scalar, joined: flag }), 25), team: list(member, 200),
  },
  {
    fee: only({ address: account, secret }),
    company: only({ name: text, vault: contract, auditorId: whole }, { vaultRoot: scalar, auditorSecret: scalar, createdTx: text }),
    period: whole, payBy: whole, plan, offline: flag, funding, visitor: oneOf("temp"),
    pendingCompany: only({ name: text, salt: hexOf(64), vaultRoot: scalar, auditorSecret: scalar }),
    invite: hexOf(64), autoPrepare: whole, months: list(whole, 1200), teamReady: whole, vaultKept: str(20_000), demo: only({}, { done: flag, month: whole }),
  },
);

export interface PayBackup {
  state: SavedAccountState;
  rows: unknown[];
}
export interface Joiner {
  vault: string;
  secret: string;
  address: string;
  root: string;
  auditor: string;
  joined: boolean;
}
/** Temporary accounts: the whole payroll of the tab. A wallet: the team with its salaries, and the vault's state. */
export type EmployerData = { book: Book } | { team: Member[]; vault: VaultKept | null };

export const isPayBackup = (x: unknown): x is PayBackup => pay(x);
export const isJoinerOf = (x: unknown, vault: string): x is Joiner => joiner(x) && (x as Joiner).vault === vault && (x as Joiner).joined && keyOf(x as Joiner);

/** A temporary payroll must still have the keys it runs on; "Go offline" removed the employer's on purpose. */
function wholeBook(b: Book, vault: string): boolean {
  if (b.company?.vault !== vault || ![b.employer, ...b.workers, ...(b.fee ? [b.fee] : [])].every(keyOf)) return false;
  return b.offline ? !b.employer.secret : !!b.employer.secret && !!b.company.vaultRoot && !!b.company.auditorSecret;
}
export function isEmployerData(x: unknown, vault: string, wallet: boolean): x is EmployerData {
  return wallet ? only({ team: list(member, 200), vault: or(oneOf(null), vaultKept) })(x) : only({ book })(x) && wholeBook((x as { book: Book }).book, vault);
}

export interface BackupFile {
  kind: "payday-backup";
  version: 1;
  network: string;
  account: string;
  label: string;
  /** Wallets: the payload, encrypted. */
  sealed?: string;
  /** Temporary accounts: the payload in plain text. */
  payload?: { data: unknown; extra?: Record<string, unknown> };
}

/** The file's contents, only when it is this account's (any account's when `account` is null). */
export async function openBackup(raw: string, who: string | null, wallet?: WalletKeys | null): Promise<{ label: string; account: string; data: unknown; extra?: Record<string, unknown> }> {
  const refuse = (m: string) => new BackupRefused(m);
  let f: BackupFile;
  try {
    f = fromJson<BackupFile>(raw);
  } catch {
    throw refuse("This file is not a Private Payday backup.");
  }
  const outer = only({ kind: oneOf("payday-backup"), version: oneOf(1), network: text, account, label: text }, { sealed: str(20_000_000), payload: only({ data: () => true }, { extra: () => true }) });
  if (!outer(f)) throw refuse("This file is not a Private Payday backup.");
  if (f.network !== NETWORK_PASSPHRASE) throw refuse("This backup is for another network.");
  if (who && f.account !== who) throw refuse("This backup is for another account.");
  // A wallet's backup is always encrypted: plain text did not come from this page.
  if (wallet && !f.sealed) throw refuse("This backup is not encrypted with this wallet's key.");
  const payload = f.sealed ? (wallet ? await unseal<BackupFile["payload"]>(wallet, `backup:${f.account}`, f.sealed) : null) : f.payload;
  if (!payload) throw refuse(f.sealed ? "This backup is encrypted for another wallet, or the wallet is not unlocked." : "This backup is empty.");
  return { label: f.label, account: f.account, data: payload.data, extra: payload.extra };
}

export const notForHere = () => new BackupRefused("This backup is not for this page, or it was changed. Nothing was loaded.");
