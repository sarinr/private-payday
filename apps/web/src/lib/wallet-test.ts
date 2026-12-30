// Test-only wallet (vite --mode wallet-test), never in the production build.
// The test sets window.__testWallet before the page loads.
import { Keypair, TransactionBuilder, hash } from "@stellar/stellar-sdk";
import { WalletError, type SavedWallet, type WalletAdapter } from "./wallet.ts";
import { look, standing, watch, type Probe, type Seen } from "./wallet-watch.ts";

const SAVED = "payday.testwallet.saved";

interface TestWalletConfig {
  secret: string;
  network: string;
  signsMessages: boolean;
  /** Reject the next N signature requests. */
  rejectNext?: number;
  /** The wallet is locked: it gives an empty address until unlocked. */
  locked?: boolean;
  /** Accounts that approved this site; the wallet gives an empty address for any other. Without it, all did. */
  approved?: string[];
  /** The page can ask for the current account without a popup. Otherwise only the one saved at connection is known. */
  live?: boolean;
}

declare global {
  interface Window {
    __testWallet?: TestWalletConfig;
    /** Switches the wallet's account or network; `silent` tells the page nothing, as most wallets do. */
    __testWalletChange?: (s: { network?: string; secret?: string; silent?: boolean }) => void;
    /** Every approval the test wallet gave, for the tests to count. */
    __testWalletLog?: string[];
  }
}

export function testAdapter(): WalletAdapter {
  const cfg = () => {
    if (!window.__testWallet) throw new WalletError("The test wallet is not set up.", "unavailable");
    return window.__testWallet;
  };
  let listener: ((s: Seen) => void) | null = null;
  const live = () => Keypair.fromSecret(cfg().secret).publicKey();
  const approved = () => !cfg().approved || cfg().approved!.includes(live());
  const probe: Probe = {
    answers: async () => !!window.__testWallet,
    address: async () => (cfg().locked || !approved() ? "" : live()),
    network: async () => cfg().network,
  };
  // The Kit keeps the address of the connection in its own memory.
  let remembered: string | undefined;
  window.__testWalletChange = (s) => {
    const c = cfg();
    if (s.secret) c.secret = s.secret;
    if (s.network) c.network = s.network;
    if (!s.silent) listener?.(approved() && !c.locked ? { address: live(), network: c.network } : { network: c.network, noaccess: true });
  };
  const maybeReject = () => {
    const c = cfg();
    if (c.rejectNext && c.rejectNext > 0) {
      c.rejectNext--;
      throw new WalletError("You declined in your wallet. Nothing was sent.", "rejected");
    }
  };
  return {
    saved() {
      try {
        const w = JSON.parse(localStorage.getItem(SAVED) ?? "null") as SavedWallet | null;
        remembered ??= w?.address;
        return w;
      } catch {
        return null;
      }
    },
    async pick() {
      maybeReject();
      remembered = live();
      return { id: "test", name: "Test wallet", address: remembered };
    },
    async check(w) {
      const seen = await look(probe, 50);
      return seen ? (standing(w.address, seen) ?? "missing") : "missing";
    },
    async address() {
      return cfg().live ? probe.address() : remembered;
    },
    async network() {
      return cfg().network;
    },
    async signTransaction(xdr) {
      if (cfg().locked) throw new WalletError("Your wallet is locked.", "locked");
      maybeReject();
      const c = cfg();
      const tx = TransactionBuilder.fromXDR(xdr, c.network);
      let name = "tx";
      try {
        const op = (tx as unknown as { operations?: { func?: unknown }[] }).operations?.[0];
        name = (JSON.parse(JSON.stringify(op?.func ?? {})) as { invoke_contract?: { function_name?: string } }).invoke_contract?.function_name ?? "tx";
      } catch {
        /* not a contract call */
      }
      (window.__testWalletLog ??= []).push(`tx:${name}`);
      tx.sign(Keypair.fromSecret(c.secret));
      return tx.toXDR();
    },
    async signMessage(message) {
      const c = cfg();
      if (!c.signsMessages) throw new WalletError("This wallet cannot sign messages.", "nomessage");
      maybeReject();
      (window.__testWalletLog ??= []).push("message");
      // SEP-53: ed25519 over sha256("Stellar Signed Message:\n" + message).
      const sig = Keypair.fromSecret(c.secret).sign(hash(Buffer.from(`Stellar Signed Message:\n${message}`)));
      return Buffer.from(sig).toString("base64");
    },
    async requestAccess() {
      maybeReject();
      const c = cfg();
      c.locked = false;
      if (c.approved && !approved()) c.approved.push(live());
      return live();
    },
    adopt(w) {
      remembered = w.address;
    },
    async disconnect() {},
    onChange(cb) {
      listener = cb;
      const stop = watch(() => (window.__testWallet?.live ? probe : null), cb, 1000);
      return () => {
        listener = null;
        stop();
      };
    },
  };
}
