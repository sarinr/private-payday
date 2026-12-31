// While a wallet employer's payroll is open and unlocked, the vault's state is read once, and again when its
// balance on chain changes. Stellar RPC forgets what strangers sent to the vault after about 7 days, and the next
// funding mixes it with the salaries. Quiet: a failure is tried again later and never shown.
import { confidentialAccount, hex, pointBytes, type Rpc } from "@payday/core";
import type { KeyPair } from "stellar-confidential-token-sdk";
import { refreshVault } from "./engine.ts";
import { getRpc } from "./rpc.ts";

const EVERY_MS = 60_000;
/** Reads of one balance that can't be opened: RPC can be a ledger behind at first. */
const TRIES = 3;

/** One look: reads the state only when the balance is not the one `seen`. */
export async function lookAtVault(rpc: Rpc, vault: string, vk: KeyPair, token: string, seen: { mark?: string; tries: number }): Promise<void> {
  const a = await confidentialAccount(rpc, token, vault);
  const mark = hex(pointBytes(a.spendable)) + hex(pointBytes(a.receiving));
  if (mark === seen.mark && seen.tries >= TRIES) return;
  if (mark !== seen.mark) Object.assign(seen, { mark, tries: 0 });
  seen.tries = (await refreshVault(rpc, vault, vk, token)) ? TRIES : seen.tries + 1;
}

export function watchVault(vault: string, keys: () => Promise<KeyPair>, token: string): () => void {
  const seen = { tries: 0 };
  let live = true;
  let busy = false;
  const look = async () => {
    if (busy) return;
    busy = true;
    try {
      const [rpc, vk] = await Promise.all([getRpc(), keys()]);
      if (live) await lookAtVault(rpc, vault, vk, token, seen);
    } catch {
      /* tried again at the next look */
    } finally {
      busy = false;
    }
  };
  void look();
  const t = setInterval(() => void look(), EVERY_MS);
  return () => {
    live = false;
    clearInterval(t);
  };
}
