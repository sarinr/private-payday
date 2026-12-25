// Choose a wallet. Only wallets tested with both transaction and message
// signing are listed; a wallet that cannot sign messages is marked first.
import { useEffect, useRef, useState } from "react";
import { adapter, connectWallet, WalletError, type WalletOption } from "../lib/wallet.ts";
import { Btn } from "./kit.tsx";
import { Out } from "./ui.tsx";

export function WalletDialog({ onClose, onConnected }: { onClose: () => void; onConnected?: () => void }) {
  const [opts, setOpts] = useState<(WalletOption & { available: boolean })[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    adapter().then((a) => a.options()).then(setOpts, () => setOpts([]));
  }, []);
  async function pick(o: WalletOption) {
    setBusy(true);
    setError(null);
    try {
      await connectWallet(o);
      onConnected?.();
      onClose();
    } catch (e) {
      setError(e instanceof WalletError ? e.message : `Could not connect: ${String((e as Error).message).slice(0, 160)}`);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog ref={ref} className="dlg" onClose={onClose} aria-labelledby="dlg-title" data-testid="wallet-dialog">
      <h2 id="dlg-title">Connect a Stellar wallet</h2>
      <p className="soft">Testnet only. This page asks your wallet to sign; it never sees your secret key.</p>
      {opts === null && <p className="soft">Looking for wallets in this browser…</p>}
      <ul className="wallets">
        {opts?.map((o) => (
          <li key={o.id}>
            <span>
              <b>{o.name}</b>
              {!o.signsMessages && <small>Cannot sign messages, so it cannot create private payday keys.</small>}
              {!o.available && <small>Not found in this browser. {o.installUrl && <Out href={o.installUrl}>Get it</Out>}</small>}
            </span>
            <Btn kind="quiet" onClick={() => pick(o)} disabled={busy || !o.available} testid={`wallet-${o.id}`}>Connect</Btn>
          </li>
        ))}
      </ul>
      {error && <p className="err" role="alert" data-testid="wallet-error">{error}</p>}
      <p><Btn kind="link" onClick={() => ref.current?.close()}>Cancel</Btn></p>
    </dialog>
  );
}
