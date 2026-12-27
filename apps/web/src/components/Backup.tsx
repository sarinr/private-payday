// "Download backup" and "Load backup": the balance state this browser keeps
// (values, blinding values, last ledger read), so the money can be opened
// after Stellar RPC drops old events or in another browser. For a wallet the
// file is encrypted with a key from the wallet signature; for a temporary
// account it holds the test keys in plain text, and the page says so first.
import { useRef, useState } from "react";
import { NETWORK_PASSPHRASE } from "../lib/wallet.ts";
import { fromJson, keepGet, keepPut, seal, toJson, unseal } from "../lib/keep.ts";
import type { WalletKeys } from "../lib/keys.ts";
import { download } from "../lib/session.ts";
import { Btn } from "./kit.tsx";

interface BackupFile {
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

export async function readBackupFile(text: string, account: string | null, wallet?: WalletKeys | null): Promise<{ label: string; account: string; data: unknown; extra?: Record<string, unknown> }> {
  const f = fromJson<BackupFile>(text);
  if (f.kind !== "payday-backup" || f.version !== 1) throw new Error("This file is not a Private Payday backup.");
  if (f.network !== NETWORK_PASSPHRASE) throw new Error("This backup is for another network.");
  if (account && f.account !== account) throw new Error("This backup is for another account.");
  const payload = f.sealed ? (wallet ? await unseal<BackupFile["payload"]>(wallet, `backup:${f.account}`, f.sealed) : null) : f.payload;
  if (!payload) throw new Error(f.sealed ? "This backup is encrypted for another wallet, or the wallet is not unlocked." : "This backup is empty.");
  return { label: f.label, account: f.account, data: payload.data, extra: payload.extra };
}

export function BackupLinks({ label, account, wallet, extra, onLoaded }: { label: string; account: string; wallet?: WalletKeys | null; extra?: Record<string, unknown>; onLoaded: () => void }) {
  const [warn, setWarn] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  async function save() {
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
      const b = await readBackupFile(await f.text(), account, wallet);
      await keepPut(b.label, b.data, wallet);
      setNote("Backup loaded.");
      onLoaded();
    } catch (e) {
      setNote(String((e as Error).message));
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
