// Plain words for the errors visitors meet, with the technical text kept for
// a "Details" link and a next step where there is one.
import { SendRefused, TxFailed, isTransient } from "@payday/core";
import { WalletError } from "./wallet.ts";
import { KeysRefused } from "./wallet-keys.ts";

export interface Problem {
  message: string;
  next?: string;
  details: string;
}

const VAULT_ERRORS: Record<number, string> = {
  3: "That run is already open.",
  5: "That agreement is not in a state that allows this.",
  8: "The worker is not registered on the confidential token yet.",
  13: "Runs must be opened month by month, in order.",
  16: "The run is not in the right state for this step.",
  17: "The amount locked did not equal the sum of the salaries.",
  19: "That worker was already paid in this run.",
  20: "The payment did not match the signed salary, so the contract refused it.",
  23: "A prepared payday exists for this company, so this step waits until it is paid.",
  27: "This month can't use a prepared payday: someone was already paid, reclaimed, or gave up their pay.",
  31: "Payday has not come yet.",
  34: "The money has not arrived in the vault yet.",
  37: "This invite already has five join requests. Ask the employer for a new invite.",
};

export function explain(e: unknown): Problem {
  const details = String((e as Error)?.message ?? e);
  // Wallet, key and send refusals already speak plainly.
  if (e instanceof WalletError || e instanceof KeysRefused || e instanceof SendRefused) return { message: details, details };
  if (e instanceof TxFailed && e.contractError !== undefined && VAULT_ERRORS[e.contractError]) {
    return { message: VAULT_ERRORS[e.contractError]!, next: "Refresh to see the current state, then try the step again.", details };
  }
  if (/friendbot/i.test(details)) return { message: "Stellar's testnet faucet did not hand out test money.", next: "It is often busy. Wait a minute and try again.", details };
  if (/crs\.aztec|setup file|ProverSetup/i.test(details)) return { message: "The prover could not download its setup file.", next: "Check your connection, or whether something blocks crs.aztec.network, then try again.", details };
  if (/prover in this page stopped/i.test(details)) return { message: "The prover in this page stopped twice.", next: "Reload the page and try again. Nothing was sent.", details };
  if (/does not match|load (a|the latest) (wallet )?backup/i.test(details)) return { message: "Your balance on chain does not match what this tab knows.", next: "Load the latest wallet backup, then try again.", details };
  if (/at the same moment/i.test(details)) return { message: "Other companies were being created at the same moment.", next: "Nothing was created. Try again.", details };
  if (/another tab|already running/i.test(details)) return { message: "Another payroll step for this vault is still running.", next: "Wait for it to finish.", details };
  if (/more than your balance|must be more than 0/i.test(details)) return { message: details.charAt(0).toUpperCase() + details.slice(1) + ".", details };
  if (isTransient(e)) return { message: "Stellar testnet did not answer.", next: "Check your connection and try again in a minute.", details };
  return { message: "Something went wrong.", next: "Refresh and try again. If it keeps happening, open Details.", details };
}
