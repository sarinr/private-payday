// The connected Stellar wallet, behind one interface. Production uses
// Stellar Wallets Kit (Creit Tech); the e2e build (vite --mode wallet-test)
// swaps in a test wallet with the same interface. The page never asks for or
// sees a secret key from a wallet. Which wallet and address were connected is
// kept (the Kit saves it), so a reload shows the same wallet at once; the
// hidden-amount keys are never kept.
import { useSyncExternalStore } from "react";
import type { Signer } from "@payday/core";
import { clearProblem } from "./problem.ts";
import { remove, write } from "./store.ts";

export const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";

export interface SavedWallet {
  id: string;
  name: string;
  address: string;
}

/** What a silent check on load found: no popup is ever opened for it. */
export type WalletCheck = "ok" | "locked" | "missing" | "other" | "network";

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
  /** Called when the wallet reports another account or network. */
  onChange(cb: (s: { address?: string; network?: string }) => void): () => void;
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
    if (!cur) return;
    const address = s.address && s.address !== cur.address ? s.address : undefined;
    const network = s.network && s.network !== NETWORK_PASSPHRASE ? s.network : undefined;
    if (address || network) {
      changed = { address, network };
      setConnection({ ...cur, status: address ? "other" : "network" });
    } else if (changed) {
      changed = null;
      setConnection({ ...cur, status: "ok" });
    }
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

/** Set when the wallet switched account or network after connecting: flows stop on it. */
let changed: { address?: string; network?: string } | null = null;
export function walletChange() {
  return changed;
}
export function clearWalletChange() {
  changed = null;
}

const disconnectSubs = new Set<() => void>();
/** Called on disconnect: keys and saved payroll state for the wallet are cleared there. */
export function onDisconnect(cb: () => void) {
  disconnectSubs.add(cb);
}

export async function disconnectWallet() {
  const a = await adapter();
  await a.disconnect().catch(() => undefined);
  if (import.meta.env.MODE === "wallet-test") remove("local", TEST_SAVED);
  unlisten?.();
  changed = null;
  for (const cb of disconnectSubs) cb();
  setConnection(null);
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

/** Before every signature: still the same account, still testnet. */
async function guard(c: Connection) {
  const a = await adapter();
  const [addr, net] = await Promise.all([a.address().catch(() => undefined), a.network().catch(() => undefined)]);
  if (changed?.network || (net && net !== NETWORK_PASSPHRASE)) throw new WalletError("Your wallet switched away from Stellar testnet. Switch back to Testnet to go on.", "network");
  if (changed?.address || (addr && addr !== c.address)) throw new WalletError(`Your wallet switched to another account. Switch back to ${c.address.slice(0, 4)}…${c.address.slice(-4)} to go on.`, "account");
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
      return asked(async () => (await adapter()).signTransaction(txXdr, c.address));
    },
  };
}

export async function signMessageWith(c: Connection, message: string): Promise<string> {
  if (!c.signsMessages) throw new WalletError(`${c.walletName} cannot sign messages, so it cannot create private payday keys. Use a temporary account, or another wallet.`, "nomessage");
  await guard(c);
  return asked(async () => (await adapter()).signMessage(message, c.address));
}
