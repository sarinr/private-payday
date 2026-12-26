// Test-only wallet for the browser tests (vite --mode wallet-test). It has the
// same interface as the real one and is never part of the production build.
// The test sets window.__testWallet before the page loads.
import { Keypair, TransactionBuilder, hash } from "@stellar/stellar-sdk";
import { WalletError, type SavedWallet, type WalletAdapter } from "./wallet.ts";

const SAVED = "payday.testwallet.saved";

interface TestWalletConfig {
  secret: string;
  network: string;
  signsMessages: boolean;
  /** Reject the next N signature requests. */
  rejectNext?: number;
  /** The wallet is locked: it gives no address until unlocked. */
  locked?: boolean;
}

declare global {
  interface Window {
    __testWallet?: TestWalletConfig;
    __testWalletChange?: (s: { address?: string; network?: string; secret?: string }) => void;
    /** Every approval the test wallet gave, for the tests to count. */
    __testWalletLog?: string[];
  }
}

export function testAdapter(): WalletAdapter {
  const cfg = () => {
    if (!window.__testWallet) throw new WalletError("The test wallet is not set up.", "unavailable");
    return window.__testWallet;
  };
  let listener: ((s: { address?: string; network?: string }) => void) | null = null;
  window.__testWalletChange = (s) => {
    const c = cfg();
    if (s.secret) c.secret = s.secret;
    if (s.network) c.network = s.network;
    listener?.({ address: Keypair.fromSecret(c.secret).publicKey(), network: c.network });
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
        return JSON.parse(localStorage.getItem(SAVED) ?? "null") as SavedWallet | null;
      } catch {
        return null;
      }
    },
    async pick() {
      maybeReject();
      return { id: "test", name: "Test wallet", address: Keypair.fromSecret(cfg().secret).publicKey() };
    },
    async check(w) {
      const c = window.__testWallet;
      if (!c) return "missing";
      if (c.locked) return "locked";
      if (Keypair.fromSecret(c.secret).publicKey() !== w.address) return "other";
      return c.network === "Test SDF Network ; September 2015" ? "ok" : "network";
    },
    async address() {
      return Keypair.fromSecret(cfg().secret).publicKey();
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
    async disconnect() {},
    onChange(cb) {
      listener = cb;
      return () => {
        listener = null;
      };
    },
  };
}
