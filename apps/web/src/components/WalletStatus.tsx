// When the saved wallet is locked, missing, on another account or another
// network: what is wrong and one next step. Never opens a wallet popup itself.
import { useState } from "react";
import { explain } from "../lib/errors.ts";
import { showProblem } from "../lib/problem.ts";
import { connectThisAccount, disconnectWallet, recheckWallet, useConnection, useThisAccount } from "../lib/wallet.ts";
import { short } from "./kit.tsx";

const TEXT: Record<string, (name: string, addr: string) => string> = {
  noaccess: (n) => `${n} is locked, or it is on an account that hasn't been connected to this site.`,
  missing: (n) => `${n} was not found in this browser. Open or install it, then check again, or disconnect and use another wallet.`,
  other: (_, a) => `Your wallet is on another account. Switch back to ${a} and check again, or use the new account. This page then forgets everything of ${a}.`,
  network: () => "Your wallet is not on Stellar testnet. Switch it to Testnet, then check again.",
};

export function WalletStatus() {
  const c = useConnection();
  const [busy, setBusy] = useState(false);
  if (!c || c.status === "ok" || c.status === "checking") return null;
  /** Asks the wallet for access: its popup opens for this click only. */
  async function connect() {
    setBusy(true);
    try {
      await connectThisAccount();
    } catch (e) {
      const p = explain(e);
      if (!p.declined && !p.cancelled) showProblem({ scope: "wallet", p });
    } finally {
      setBusy(false);
    }
  }
  const name = c.walletName === "test" ? "Your wallet" : c.walletName || "Your wallet";
  return (
    <div className="wstatus" role="status" data-testid="wallet-status" data-status={c.status}>
      <p>{TEXT[c.status]!(name, short(c.address))}</p>
      <div className="row">
        {c.status === "noaccess" && <button type="button" className="b b-quiet b-small" disabled={busy} onClick={() => void connect()} data-testid="wallet-connect-this">Connect this account</button>}
        <button type="button" className="b b-quiet b-small" disabled={busy} aria-busy={busy || undefined} onClick={async () => { setBusy(true); await recheckWallet().finally(() => setBusy(false)); }} data-testid="wallet-recheck">Check again</button>
        {c.status === "other" && <button type="button" className="b b-quiet b-small" disabled={busy} onClick={async () => { setBusy(true); await useThisAccount().finally(() => setBusy(false)); }} data-testid="wallet-use-this">Use this account</button>}
        <button type="button" className="b b-link" onClick={() => void disconnectWallet()} data-testid="wallet-disconnect">Disconnect</button>
      </div>
    </div>
  );
}
