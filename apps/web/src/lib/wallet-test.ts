// Test-only wallet for the browser tests (vite --mode wallet-test). It has the
// same interface as the real one and is never part of the production build.
// The test sets window.__testWallet before the page loads.
import { Keypair, TransactionBuilder, hash } from "@stellar/stellar-sdk";
import { WalletError, type WalletAdapter } from "./wallet.ts";

interface TestWalletConfig {
  secret: string;
  network: string;
  signsMessages: boolean;
  /** Reject the next N signature requests. */
  rejectNext?: number;
}

declare global {
  interface Window {
    __testWallet?: TestWalletConfig;
    __testWalletChange?: (s: { address?: string; network?: string; secret?: string }) => void;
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
    async options() {
      return [{ id: "test", name: "Test wallet", signsMessages: !!window.__testWallet?.signsMessages, available: !!window.__testWallet }];
    },
    async connect() {
      return Keypair.fromSecret(cfg().secret).publicKey();
    },
    async address() {
      return Keypair.fromSecret(cfg().secret).publicKey();
    },
    async network() {
      return cfg().network;
    },
    async signTransaction(xdr) {
      maybeReject();
      const c = cfg();
      const tx = TransactionBuilder.fromXDR(xdr, c.network);
      tx.sign(Keypair.fromSecret(c.secret));
      return tx.toXDR();
    },
    async signMessage(message) {
      const c = cfg();
      if (!c.signsMessages) throw new WalletError("This wallet cannot sign messages.", "nomessage");
      maybeReject();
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
