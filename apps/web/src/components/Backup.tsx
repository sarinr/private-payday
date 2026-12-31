// Download and load the kept balance state (values, blinding values, last ledger read). Wallets: encrypted
// with a key from the wallet signature. Temporary accounts: plain text, after a warning.
import { useRef, useState } from "react";
import { isTransient } from "@payday/core";
import { NETWORK_PASSPHRASE } from "../lib/wallet.ts";
import { notForHere, openBackup, type BackupFile } from "../lib/backup.ts";
import { keepGet, keepPut, seal, toJson } from "../lib/keep.ts";
import type { WalletKeys } from "../lib/keys.ts";
import { download } from "../lib/session.ts";
import { Btn } from "./kit.tsx";

export function BackupLinks({ label, account, wallet, extra, check, before, onLoaded }: { label: string; account: string; /** Whether the file's contents are what this page keeps under `label`. */ check: (data: unknown) => boolean; wallet?: WalletKeys | null; extra?: Record<string, unknown>; /** Brings what is kept up to date before it is saved. */ before?: () => Promise<void>; onLoaded: () => void | Promise<void> }) {
  const [warn, setWarn] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  async function save() {
    await before?.();
    const data = await keepGet(label, wallet);
    if (!data) return setNote("Nothing to back up yet: open your balance first.");
    if (!wallet && !warn) return setWarn(true);
    const file: BackupFile = { kind: "payday-backup", version: 1, network: NETWORK_PASSPHRASE, account, label };
    if (wallet) file.sealed = await seal(wallet, `backup:${account}`, { data, extra });
    else file.payload = { data, extra };
    download(`payday-backup-${account.slice(0, 6)}.json`, toJson(file));
    setWarn(false);
    setNote(wallet ? "Backup saved. It opens only with this wallet's key message." : "Backup saved. Keep it private.");
  }
  async function load(f: File) {
    try {
      const b = await openBackup(await f.text(), account, wallet);
      if (b.label !== label || !check(b.data)) throw notForHere();
      await keepPut(label, b.data, wallet);
      await onLoaded();
      setNote("Backup loaded.");
    } catch (e) {
      setNote(isTransient(e) ? "Stellar testnet did not answer, so the backup was not fully loaded. Load it again in a minute." : String((e as Error).message));
    }
  }
  return (
    <span className="backup" data-testid="backup">
      <span className="links">
        <Btn kind="link" onClick={() => void save()} testid="backup-download">{warn ? "Download anyway" : "Download backup"}</Btn>
        <Btn kind="link" onClick={() => input.current?.click()} testid="backup-load">Load backup</Btn>
      </span>
      <input ref={input} type="file" accept="application/json,.json" className="vh" tabIndex={-1} aria-hidden="true" data-testid="backup-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void load(f); }} />
      <span className="small soft backup-note" role="status">{warn ? (extra ? "This file holds your temporary account's test keys: anyone with it can spend this test money." : "This file holds balances and salaries in plain text. Keep it private.") : note ?? "\u00a0"}</span>
    </span>
  );
}
