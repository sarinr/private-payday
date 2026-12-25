// The connected Stellar wallet, behind one interface. Production uses
// Stellar Wallets Kit (Creit Tech) with the wallets we tested; the e2e build
// (vite --mode wallet-test) swaps in a test wallet with the same interface.
// The page never asks for or sees a secret key from a wallet.
import { useSyncExternalStore } from "react";
import type { Signer } from "@payday/core";

export const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";

export interface WalletOption {
  id: string;
  name: string;
  /** Whether this wallet can sign a message (needed for hidden-amount keys). */
  signsMessages: boolean;
  installUrl?: string;
}

export interface WalletAdapter {
  options(): Promise<(WalletOption & { available: boolean })[]>;
  connect(id: string): Promise<string>;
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
    readonly kind: "rejected" | "unavailable" | "network" | "account" | "nomessage" | "other",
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

// ---- connection state (memory only) ----------------------------------------

export interface Connection {
  walletId: string;
  walletName: string;
  address: string;
  signsMessages: boolean;
}

let conn: Connection | null = null;
const subs = new Set<() => void>();
function emit() {
  for (const s of subs) s();
}
export function getConnection() {
  return conn;
}
export function setConnection(c: Connection | null) {
  conn = c;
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

/** Connects, checks the network, and records the account. */
export async function connectWallet(o: WalletOption): Promise<Connection> {
  const a = await adapter();
  const address = await a.connect(o.id);
  const net = await a.network().catch(() => undefined);
  if (net && net !== NETWORK_PASSPHRASE) throw new WalletError("Your wallet is not on Stellar testnet. Switch it to Testnet and try again.", "network");
  const c = { walletId: o.id, walletName: o.name, address, signsMessages: o.signsMessages };
  setConnection(c);
  a.onChange((s) => {
    const cur = getConnection();
    if (!cur) return;
    const address = s.address && s.address !== cur.address ? s.address : undefined;
    const network = s.network && s.network !== NETWORK_PASSPHRASE ? s.network : undefined;
    if (address || network) changed = { address, network };
    emit();
  });
  return c;
}

/** Set when the wallet switched account or network after connecting: flows stop on it. */
let changed: { address?: string; network?: string } | null = null;
export function walletChange() {
  return changed;
}
export function clearWalletChange() {
  changed = null;
}

export async function disconnectWallet() {
  const a = await adapter();
  await a.disconnect().catch(() => undefined);
  changed = null;
  setConnection(null);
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
    async sign(txXdr, passphrase) {
      if (passphrase !== NETWORK_PASSPHRASE) throw new WalletError("This page signs on Stellar testnet only.", "network");
      await guard(c);
      onAsk?.();
      return (await adapter()).signTransaction(txXdr, c.address);
    },
  };
}

export async function signMessageWith(c: Connection, message: string): Promise<string> {
  if (!c.signsMessages) throw new WalletError(`${c.walletName} cannot sign messages, so it cannot create private payday keys. Use a temporary account, or another wallet.`, "nomessage");
  await guard(c);
  return (await adapter()).signMessage(message, c.address);
}
