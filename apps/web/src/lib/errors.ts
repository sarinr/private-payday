// Plain words for every error: what happened, whether anything was sent, and one next step.
// Declining in the wallet is a short note, not an error.
import { SendRefused, StillOnItsWay, TxFailed, isTransient } from "@payday/core";
import { BackupRefused } from "./backup.ts";
import { VaultNotRead, VaultUnreadable } from "./engine.ts";
import { WalletError } from "./wallet.ts";
import { KeysRefused } from "./wallet-keys.ts";

export interface Problem {
  message: string;
  next?: string;
  details: string;
  /** Whether anything reached the chain: "no" is said plainly in the message. */
  sent?: "no" | "yes" | "unknown";
  /** "Try again" is offered: the step can run again without sending anything twice. */
  retry?: boolean;
  /** The button's text, when it does not repeat the action. */
  retryText?: string;
  /** The person declined in their wallet. */
  declined?: boolean;
  /** Not an error: a short note about what happened (closable, like an error). */
  info?: boolean;
  /** Nothing to say: the person closed a picker. */
  cancelled?: boolean;
}

/** Vault contract errors: [what happened, next step]. Each was refused before anything moved. */
const VAULT_ERRORS: Record<number, [string, string]> = {
  1: ["Only the employer can do this.", "Connect the employer's wallet."],
  2: ["Only the worker of this agreement can do this.", "Connect the worker's wallet."],
  3: ["This month is already open.", "The page shows it now."],
  4: ["That agreement does not exist in this vault.", "Ask the employer for a new offer."],
  5: ["That offer was already signed, declined or ended.", "The page shows its current state."],
  6: ["The salary does not match the signed agreement.", "Check the amount and try again."],
  8: ["The worker has no private account on this token yet.", "The worker joins first, from the invite link."],
  9: ["This company has the most agreements a vault allows.", "End an agreement first."],
  12: ["That month is not valid.", "Pick another month."],
  13: ["Months must be opened in order.", "Open the earlier month first."],
  14: ["Payday must be in the future.", "Pick a later payday."],
  15: ["This month is not open yet.", "Open the month first."],
  16: ["This month is not at that step.", "The page shows the step it is at."],
  17: ["The amount to lock is not the sum of the salaries.", "Try again: the page works the total out again."],
  19: ["That worker was already paid this month.", "Nothing else is needed for them."],
  20: ["The payment did not match the signed salary, so the contract refused it.", "Nothing was paid."],
  23: ["A prepared payday exists, so this waits until payday is paid.", "Pay the team on payday first."],
  24: ["There is no prepared payday for this company.", "Prepare payday first."],
  25: ["Payday is already set and can't change.", "Wait for payday."],
  26: ["Payday is not set yet.", "The page finishes checking the payments first."],
  27: ["This month can't use a prepared payday: someone was already paid, reclaimed, or gave up their pay.", "Pay this month the ordinary way."],
  28: ["A prepared payment does not match what the employer signed.", "Prepare payday again."],
  29: ["Not every prepared payment is uploaded yet.", "Try again: the page uploads the rest."],
  30: ["A prepared payment failed its check against the chain.", "Prepare payday again."],
  31: ["Payday has not come yet.", "Try again when the countdown ends."],
  32: ["Payday is too far ahead (90 days at most).", "Pick an earlier payday."],
  33: ["The total for this month was not committed yet.", "Commit the total first."],
  34: ["The money has not arrived in the vault yet.", "Try again in a minute."],
  35: ["This company's payday checks are already set.", "Nothing else is needed."],
  37: ["This invite already has five join requests.", "Ask the employer for a new invite."],
  38: ["That list of offers is not valid (25 at most, no repeats).", "Check the team and try again."],
  39: ["The amount must be more than zero.", "Enter an amount."],
};

const FACTORY_ERRORS: Record<number, [string, string]> = {
  1: ["This account already has its own auditor key.", "Try again: the page joins with the existing key."],
  2: ["This invite is not for a company this page knows.", "Ask the employer for a new invite."],
};

/** The demo faucet's limits: 100,000 test dollars a time, 1,000,000 for one account. */
const FAUCET_ERRORS: Record<number, [string, string]> = {
  1: ["The faucet gives at most 100,000 test dollars at a time.", "Try again."],
  2: ["This account has already had all the test dollars the faucet gives to one account.", "Send test dollars to it from another account, or pay a smaller total."],
};

const TOKEN_ERRORS: Record<number, [string, string]> = {
  3500: ["This account already has a private balance.", "The page uses the one it has."],
  3501: ["That account has no private balance yet.", "It joins a company from an invite link first."],
  3502: ["The amount must be more than zero.", "Enter an amount."],
  3506: ["The proof did not match the balance on chain, which changed meanwhile.", "Try again: the page reads the balance and makes a new proof."],
};

/** Each contract counts its errors from 1: the same number means something else in another contract. */
function meaning(details: string, code: number): [string, string] | undefined {
  if (code >= 3500) return TOKEN_ERRORS[code];
  if (/^mint test dollars\b/.test(details)) return FAUCET_ERRORS[code];
  if (/^(merge|withdraw|private send|deposit|mint_and_forward)\b/.test(details)) return undefined;
  return (/\b(join|create_company|register_auditor)\b/.test(details) ? FACTORY_ERRORS : VAULT_ERRORS)[code];
}

/** Network refusals before inclusion: nothing was applied and no fee was taken. */
const RESULT_CODES: Record<string, [string, string]> = {
  tx_too_late: ["Your approval came after this transaction expired. Nothing was sent.", "Try again, and approve within a few minutes."],
  tx_bad_auth: ["The network refused the signature: it is not from the account this page uses. Nothing was sent.", "Check that your wallet is on the account shown at the top, then try again."],
  tx_insufficient_balance: ["Your account doesn't have enough test XLM for the network fee. Nothing was sent.", "Add test XLM to it, then try again."],
  tx_insufficient_fee: ["Stellar testnet is busy and asked for a higher fee. Nothing was sent.", "Try again in a minute."],
  tx_bad_seq: ["Another transaction from this account went first. Nothing was sent.", "Try again."],
};

export function explain(e: unknown): Problem {
  const details = String((e as Error)?.message ?? e);
  if (e instanceof WalletError) {
    if (e.kind === "cancelled") return { message: "", details: "", sent: "no", cancelled: true };
    if (e.kind === "rejected") return { message: "You declined. Nothing was sent.", details: "", sent: "no", declined: true };
    if (e.kind === "network") return { message: "Your wallet is not on Stellar testnet. Nothing was sent.", next: "Switch it to Testnet, then try again.", details, sent: "no", retry: true };
    if (e.kind === "account") return { message: e.message, details, sent: "no", retry: true };
    if (e.kind === "locked") return { message: "Your wallet is locked.", next: "Unlock it, then try again.", details, sent: "no", retry: true };
    if (e.kind === "nomessage") return { message: "This wallet can't sign messages, so it can't create private payday keys. Nothing was sent.", next: "Use another wallet, or a temporary account.", details: "", sent: "no" };
    if (e.kind === "unavailable") return { message: "Your wallet did not answer.", next: "Check that it is installed and unlocked in this browser, then try again.", details, sent: "no", retry: true };
    return { message: "Your wallet reported a problem. Nothing was sent.", next: "Try again.", details, sent: "no", retry: true };
  }
  if (e instanceof KeysRefused || e instanceof SendRefused) return { message: sentence(details), next: "Nothing was sent.", details: "", sent: "no" };
  // Locking money calls the asset contract too: its errors 10 (balance) and 13 (no trustline) are not the vault's.
  if (e instanceof TxFailed && /\bfund_run\b/.test(details) && (e.contractError === 10 || e.contractError === 13)) {
    return { message: "Your account doesn't hold enough of this payroll's money to lock. Nothing was sent.", next: "Add Circle testnet USDC at faucet.circle.com (the account needs a USDC trustline), or fund this month from another chain.", details, sent: "no" };
  }
  if (e instanceof TxFailed && /\bfund_run\b/.test(details) && e.contractError === 100) return { message: "The test dollars are not in this account yet. Nothing was sent.", next: "Try again in a few seconds.", details, sent: "no", retry: true };
  if (e instanceof TxFailed && e.contractError !== undefined) {
    const hit = meaning(details, e.contractError);
    // Refused in simulation: nothing was sent. Included and failed: it reached the chain, and nothing changed.
    if (hit) return { message: `${hit[0]} ${e.hash ? "It failed on chain, so nothing changed." : "Nothing was sent."}`, next: hit[1], details, sent: e.hash ? "yes" : "no", retry: [17, 29, 31, 34, 3506].includes(e.contractError) };
  }
  if (e instanceof TxFailed && e.resultCode) {
    const hit = RESULT_CODES[e.resultCode];
    if (hit) return { message: hit[0], next: hit[1], details, sent: "no", retry: true };
  }
  if (/Error\(Auth|require_auth|not authorized/i.test(details)) return { message: "This account may not sign this step. Nothing was sent.", next: "Check that the right account is connected.", details, sent: "no" };
  if (/friendbot/i.test(details)) return { message: "Stellar's testnet faucet did not hand out test XLM. Nothing was sent.", next: "It is often busy. Try again in a minute.", details, sent: "no", retry: true };
  if (/crs\.aztec|setup file|ProverSetup/i.test(details)) return { message: "The prover could not download its setup file. Nothing was sent.", next: "Check that nothing blocks crs.aztec.network, then try again.", details, sent: "no", retry: true };
  if (/prover in this page stopped/i.test(details)) return { message: "The prover in this page stopped twice. Nothing was sent.", next: "Try again. If it stops again, use another browser.", details, sent: "no", retry: true };
  if (/does not match|load (a|the latest) (wallet )?backup/i.test(details)) return { message: "Your balance on chain does not match the payments Stellar RPC still keeps (about 7 days). Nothing was sent.", next: "Load the latest wallet backup.", details, sent: "no" };
  if (/many people are joining/i.test(details)) return { message: "Many people are joining. Nothing was sent.", next: "Try again.", details, sent: "no", retry: true };
  if (/at the same moment/i.test(details)) return { message: "Other companies were being created at the same moment. Nothing was created.", next: "Try again.", details, sent: "no", retry: true };
  if (/payday is already set/i.test(details)) return { message: "Payday is already set and can't change.", next: "The page shows it now.", details: "", sent: "no" };
  if (/prepared payments are not in this browser/i.test(details)) return { message: "The prepared payments are not in this browser, so payday can't be set from here. Nothing was sent.", next: "Prepare payday again.", details: "", sent: "no" };
  if (/another tab|already running/i.test(details)) return { message: "Another step for this payroll is still running.", next: "Wait for it to finish.", details, sent: "no" };
  if (/not known in this browser/i.test(details)) return { message: "This browser does not know every salary of this month. Nothing was sent.", next: "Enter the salaries again on the Money step.", details, sent: "no" };
  if (/more than your balance|must be more than 0|more than zero/i.test(details)) return { message: `${sentence(details)} Nothing was sent.`, details: "", sent: "no" };
  if (/no EVM wallet/i.test(details)) return { message: "No EVM wallet was found in this browser. Nothing was sent.", next: "Install one, such as MetaMask, to pay from another chain.", details: "", sent: "no" };
  if (e instanceof VaultUnreadable) {
    const next = "Load your employer backup below, then try again.";
    if (e.sent) return { message: "Somebody sent money to this company's vault, and this browser can't read it. Nothing was locked.", next, details, sent: "no", retry: true };
    return { message: "This browser can't open the balance of this company's vault: it changed longer ago than Stellar RPC keeps events. Nothing was locked.", next, details, sent: "no", retry: true };
  }
  if (e instanceof VaultNotRead) return { message: "Stellar testnet did not answer, so the vault could not be checked. Nothing was locked.", next: "Try again in a minute.", details, sent: "no", retry: true };
  if (e instanceof BackupRefused) return { message: details, details: "", sent: "no" };
  if (e instanceof StillOnItsWay) return { message: `Your USDC left ${e.chain} and is on its way. Circle has not confirmed it yet.`, next: "It is not lost, and nothing is sent again. Check again in a few minutes.", details, sent: "yes", retry: true, retryText: "Check again" };
  if (/transfer was (reverted|cancelled) on/i.test(details)) return { message: `${sentence(details)} Nothing was sent.`, next: "You can send it again.", details, sent: "no" };
  if (/approval was reverted on/i.test(details)) return { message: `${sentence(details)} Nothing was sent.`, next: "Try again.", details, sent: "no", retry: true };
  if (/fee went up/i.test(details)) return { message: "Circle's fee went up since the quote. Nothing was sent.", next: "Look at the new fee and try again.", details, sent: "no", retry: true };
  if (/less USDC/i.test(details)) return { message: `${sentence(details)} Nothing was sent.`, next: "Add USDC on that chain, or pick another.", details: "", sent: "no" };
  if (/was not sent before the page reloaded/i.test(details)) return { message: "The transfer was not sent before the page reloaded. Nothing was sent.", next: "Send it again with the button below.", details: "", sent: "no" };
  if (/no transfer is visible yet/i.test(details)) return { message: "Your EVM account sent something after the approval, but the transfer is not visible yet. Nothing more was sent.", next: "Try again in a minute.", details, sent: "unknown", retry: true };
  if (/has not arrived in the vault/i.test(details)) return { message: "The USDC has not reached the vault yet. It is not lost.", next: "Try again in a few minutes.", details, sent: "yes", retry: true };
  if (isTransient(e)) return { message: "Stellar testnet did not answer. Nothing was sent.", next: "Try again in a minute.", details, sent: "no", retry: true };
  return { message: "This step did not finish.", next: "Try again. If it happens again, open Details.", details, sent: "unknown", retry: true };
}

const sentence = (s: string) => {
  const t = s.charAt(0).toUpperCase() + s.slice(1);
  return /[.!?]$/.test(t) ? t : `${t}.`;
};
