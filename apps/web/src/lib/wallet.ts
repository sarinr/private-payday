// The connected Stellar wallet behind one interface: Stellar Wallets Kit, or the test wallet in the
// wallet-test build. The page never asks for a secret key; the hidden-amount keys are never kept.
import { useSyncExternalStore } from "react";
import { Keypair, TransactionBuilder, hash } from "@stellar/stellar-sdk";
import type { Signer } from "@payday/core";
import { clearProblem } from "./problem.ts";
import { remove, write } from "./store.ts";
import { TESTNET, standing, type Seen } from "./wallet-watch.ts";

export const NETWORK_PASSPHRASE = TESTNET;

export interface SavedWallet {
  id: string;
  name: string;
  address: string;
}

/**
 * What a silent check found: no popup is ever opened for it. "noaccess": the wallet gives no address,
 * because it is locked or its current account has not approved this site (it does not say which).
 */
export type WalletCheck = "ok" | "noaccess" | "missing" | "other" | "network";
/** The connected account is not the one the wallet is on, as far as the page can tell. */
export const isAway = (s: Connection["status"]) => s === "other" || s === "noaccess";

export interface WalletAdapter {
  /** The wallet and address saved by the last connection, read without prompting. */
  saved(): SavedWallet | null;
  /** Opens the wallet picker. */
  pick(): Promise<SavedWallet>;
  /** Checks a saved wallet without opening any popup. */
  check(w: SavedWallet): Promise<WalletCheck>;
  /** The wallet's current account, without prompting. */
  address(): Promise<string | undefined>;
  network(): Promise<string | undefined>;
  signTransaction(xdr: string, address: string): Promise<string>;
  signMessage(message: string, address: string): Promise<string>;
  disconnect(): Promise<void>;
  /** Makes `address` the connected account (the wallet switched to it). */
  adopt(w: SavedWallet): void;
  /** Asks the wallet for access to its current account. Opens its popup: only after a click. */
  requestAccess(): Promise<string>;
  /** Called with what the wallet says about its account and network, whenever the page can see it. */
  onChange(cb: (s: Seen) => void): () => void;
}

export class WalletError extends Error {
  constructor(
    message: string,
    readonly kind: "rejected" | "cancelled" | "unavailable" | "locked" | "network" | "account" | "nomessage" | "other",
  ) {
    super(message);
  }
}

let adapterP: Promise<WalletAdapter> | null = null;
export function adapter(): Promise<WalletAdapter> {
  adapterP ??= import.meta.env.MODE === "wallet-test"
    ? import("./wallet-test.ts").then((m) => m.testAdapter())
    : import("./wallet-kit.ts").then((m) => m.kitAdapter());
  return adapterP;
}

// ---- connection state -------------------------------------------------------

export interface Connection {
  walletId: string;
  walletName: string;
  address: string;
  signsMessages: boolean;
  /** "checking" right after a reload, until the silent check answers. */
  status: WalletCheck | "checking";
}

const KIT_ADDRESS = "@StellarWalletsKit/activeAddress";
const KIT_MODULE = "@StellarWalletsKit/selectedModuleId";
const TEST_SAVED = "payday.testwallet.saved";

/** Read at start-up, before React renders, so the header never flashes "Connect wallet". */
function savedAtStart(): Connection | null {
  try {
    if (import.meta.env.MODE === "wallet-test") {
      const t = JSON.parse(localStorage.getItem(TEST_SAVED) ?? "null") as SavedWallet | null;
      return t ? { walletId: t.id, walletName: t.name, address: t.address, signsMessages: true, status: "checking" } : null;
    }
    const id = localStorage.getItem(KIT_MODULE);
    const address = localStorage.getItem(KIT_ADDRESS);
    return id && address && /^G[A-Z2-7]{55}$/.test(address) ? { walletId: id, walletName: id, address, signsMessages: true, status: "checking" } : null;
  } catch {
    return null;
  }
}

let conn: Connection | null = savedAtStart();
const subs = new Set<() => void>();
function emit() {
  for (const s of subs) s();
}
export function getConnection() {
  return conn;
}
function setConnection(c: Connection | null) {
  const changedWallet = conn?.address !== c?.address || conn?.walletId !== c?.walletId;
  conn = c;
  if (changedWallet) clearProblem();
  emit();
}
export function useConnection(): Connection | null {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => conn,
  );
}

let unlisten: (() => void) | null = null;
function listen(a: WalletAdapter) {
  unlisten?.();
  unlisten = a.onChange((s) => {
    const cur = getConnection();
    const now = cur && standing(cur.address, s);
    if (!cur || !now) return;
    changed = now === "ok" ? null : { address: now === "other" ? s.address : undefined, network: now === "network" ? s.network : undefined };
    if (now === cur.status) return;
    // The wallet left this account: its keys leave the page at once.
    if (isAway(now) && !isAway(cur.status)) for (const cb of awaySubs) cb();
    setConnection({ ...cur, status: now });
  });
}

/** After a reload: checks the saved wallet silently (never a popup). */
export async function restoreWallet(): Promise<void> {
  const start = conn;
  if (!start) return;
  const a = await adapter();
  const saved = a.saved();
  if (!saved || saved.address !== start.address) return setConnection(null);
  const status = await a.check(saved).catch(() => "missing" as const);
  if (getConnection() !== start) return;
  setConnection({ ...start, walletName: saved.name, status });
  listen(a);
}

/** Opens the wallet picker, checks the network, and records the account. */
export async function connectWallet(): Promise<Connection> {
  const a = await adapter();
  const w = await a.pick();
  const net = await a.network().catch(() => undefined);
  if (net && net !== NETWORK_PASSPHRASE) throw new WalletError("Your wallet is not on Stellar testnet. Switch it to Testnet and try again.", "network");
  if (import.meta.env.MODE === "wallet-test") write("local", TEST_SAVED, JSON.stringify(w));
  changed = null;
  const c: Connection = { walletId: w.id, walletName: w.name, address: w.address, signsMessages: true, status: "ok" };
  setConnection(c);
  listen(a);
  return c;
}

/** Checks the connected wallet again (after the person unlocked or switched it). */
export async function recheckWallet(): Promise<void> {
  const c = conn;
  if (!c) return;
  const a = await adapter();
  const status = await a.check({ id: c.walletId, name: c.walletName, address: c.address }).catch(() => "missing" as const);
  if (status === "ok") changed = null;
  if (getConnection() === c) setConnection({ ...c, status });
}

/** "Connect this account": asks the wallet for access to the account it is on, then uses that account. */
export async function connectThisAccount(): Promise<void> {
  const c = conn;
  if (!c) return;
  const address = await (await adapter()).requestAccess();
  if (address === c.address) return recheckWallet();
  await useThisAccount(address);
}

/** Set when the wallet switched account or network after connecting: flows stop on it. */
let changed: { address?: string; network?: string } | null = null;
export function walletChange() {
  return changed;
}
export function clearWalletChange() {
  changed = null;
}

/**
 * The wallet switched account and the person keeps the new one: everything of the old account
 * (keys, payroll in this tab) is cleared first, as on disconnect, so two accounts never mix.
 */
export async function useThisAccount(granted?: string): Promise<void> {
  const c = conn;
  if (!c) return;
  const a = await adapter();
  const address = granted ?? changed?.address ?? (await a.address().catch(() => undefined));
  if (!address || address === c.address) return recheckWallet();
  for (const cb of disconnectSubs) cb();
  changed = null;
  const w = { id: c.walletId, name: c.walletName, address };
  a.adopt(w);
  if (import.meta.env.MODE === "wallet-test") write("local", TEST_SAVED, JSON.stringify(w));
  setConnection({ ...c, address, status: "checking" });
  startAgain();
}

/** A new page load drops everything the old account had in memory, also a step that was still running. */
const startAgain = () => typeof location !== "undefined" && location.reload();

const awaySubs = new Set<() => void>();
/** Called when the wallet moves to another account while the page is open. */
export function onAway(cb: () => void) {
  awaySubs.add(cb);
}

const disconnectSubs = new Set<() => void>();
/** Called on disconnect: keys and saved payroll state for the wallet are cleared there. */
export function onDisconnect(cb: () => void) {
  disconnectSubs.add(cb);
}

export async function disconnectWallet() {
  // Off the screen first; the wallet's own disconnect may take a moment.
  unlisten?.();
  changed = null;
  for (const cb of disconnectSubs) cb();
  setConnection(null);
  if (import.meta.env.MODE === "wallet-test") remove("local", TEST_SAVED);
  await (await adapter()).disconnect().catch(() => undefined);
  startAgain();
}

// ---- "Approve in wallet" -----------------------------------------------------

let asking = 0;
const askSubs = new Set<() => void>();
function setAsking(d: number) {
  asking = Math.max(0, asking + d);
  for (const s of askSubs) s();
}
/** True while the page waits for the wallet to approve something. */
export function useWalletAsking(): boolean {
  return useSyncExternalStore(
    (cb) => {
      askSubs.add(cb);
      return () => askSubs.delete(cb);
    },
    () => asking > 0,
  );
}
async function asked<T>(fn: () => Promise<T>): Promise<T> {
  setAsking(1);
  try {
    return await fn();
  } finally {
    setAsking(-1);
  }
}

export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** Before every signature: still the same account, still testnet. */
async function guard(c: Connection) {
  const a = await adapter();
  const [addr, net] = await Promise.all([a.address().catch(() => undefined), a.network().catch(() => undefined)]);
  if (changed?.network || (net && net !== NETWORK_PASSPHRASE)) throw new WalletError("Your wallet switched away from Stellar testnet. Switch back to Testnet to go on.", "network");
  if (changed?.address || conn?.status === "noaccess" || (addr && addr !== c.address)) throw new WalletError(`Your wallet switched to another account. Switch back to ${shortAddress(c.address)} to go on.`, "account");
}

export const signedByOther = (c: Connection) => new WalletError(`Your wallet signed with another account. Switch to ${shortAddress(c.address)} and try again.`, "account");

// stellar-sdk 17.4 wraps the bytes ({ value }); older XDR used accessor functions.
type Sig = { signature: Uint8Array | { value: Uint8Array } | (() => Uint8Array) };
const sigBytes = (s: Sig): Uint8Array => {
  const v = typeof s.signature === "function" ? s.signature() : s.signature;
  return v instanceof Uint8Array ? v : v.value;
};

/** The wallet returned the transaction the page built, with a valid signature from `address`. */
export function signedAsBuilt(builtXdr: string, signedXdr: string, address: string): boolean {
  try {
    const built = TransactionBuilder.fromXDR(builtXdr, NETWORK_PASSPHRASE);
    const signed = TransactionBuilder.fromXDR(signedXdr, NETWORK_PASSPHRASE);
    const h = built.hash();
    if (!Buffer.from(signed.hash()).equals(Buffer.from(h))) return false;
    const kp = Keypair.fromPublicKey(address);
    return (signed.signatures as unknown as Sig[]).some((s) => kp.verify(Buffer.from(h), Buffer.from(sigBytes(s))));
  } catch {
    return false;
  }
}

/** SEP-53: an ed25519 signature by `address` over sha256("Stellar Signed Message:\n" + message). */
export function messageSignedBy(message: string, signature: Uint8Array, address: string): boolean {
  try {
    return signature.length === 64 && Keypair.fromPublicKey(address).verify(hash(Buffer.from(`Stellar Signed Message:\n${message}`)), Buffer.from(signature));
  } catch {
    return false;
  }
}

/** A core Signer that asks the wallet for each transaction. */
export function walletSigner(c: Connection, onAsk?: () => void): Signer {
  return {
    publicKey: c.address,
    // A person approves each signature: transactions get more time before they expire.
    interactive: true,
    async sign(txXdr, passphrase) {
      if (passphrase !== NETWORK_PASSPHRASE) throw new WalletError("This page signs on Stellar testnet only.", "network");
      await guard(c);
      onAsk?.();
      const signed = await asked(async () => (await adapter()).signTransaction(txXdr, c.address));
      // Some wallets sign with their current account whatever the page asked for: send nothing then.
      if (!signedAsBuilt(txXdr, signed, c.address)) throw signedByOther(c);
      return signed;
    },
  };
}

export async function signMessageWith(c: Connection, message: string): Promise<string> {
  if (!c.signsMessages) throw new WalletError(`${c.walletName} cannot sign messages, so it cannot create private payday keys. Use a temporary account, or another wallet.`, "nomessage");
  await guard(c);
  return asked(async () => (await adapter()).signMessage(message, c.address));
}
