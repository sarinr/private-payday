// Who signs what in the current payroll: temporary keys from the book, or the
// connected wallet plus the page's fee account.
import { createContext, useContext, type ReactNode } from "react";
import type { Job } from "./job.ts";
import { newAccountKeys, type Rpc } from "@payday/core";
import type { KeyPair } from "stellar-confidential-token-sdk";
import { getBook, type Book } from "./book.ts";
import { C, ensureFeeAccount, tempEmployerKeys, tempWho, type EmployerKeys, type Who } from "./engine.ts";

export interface Actors {
  mode: Book["mode"];
  /** The employer, or null when this page does not act for the employer (offline, or a worker's wallet). */
  employer(): Who | null;
  employerKeys(): EmployerKeys | null;
  worker(i: number): Who | null;
  workerKeys(i: number): Promise<{ keys: KeyPair; auditor: bigint } | null>;
  fee(rpc: Rpc): Promise<Who>;
  /** Salt and key sources for a new company: random for temporary accounts, from the wallet's keys otherwise. */
  /** Wallet employers: a salary's r_a from the wallet keys, so it can be rebuilt in another browser. */
  blindFor?: (vault: string, worker: string) => Promise<bigint>;
  companyKeys(): Promise<{ salt: Uint8Array; vaultKeys?: (v: string) => Promise<KeyPair>; auditor?: (v: string) => Promise<bigint> }>;
  /** Wallet mode: how many wallet approvals a step needs is shown before it starts. */
  wallet: boolean;
  /** Wallet mode after a reload: the keys are not in memory yet. */
  locked?: boolean;
  /** Asks for the key message ("Unlock my payroll"). */
  unlock?: () => void;
  unlockJob?: Job;
  /** Wallet mode: the keys from the key message, once unlocked (they encrypt what the browser keeps). */
  walletKeys?: import("./keys.ts").WalletKeys | null;
}

const big = (h: string) => BigInt("0x" + h);

export function tempActors(): Actors {
  return {
    mode: "temp",
    wallet: false,
    employer() {
      const b = getBook()!;
      return b.employer.secret ? tempWho(b.employer.secret, "the employer") : null;
    },
    employerKeys() {
      const b = getBook()!;
      return b.company?.vaultRoot ? tempEmployerKeys(b) : null;
    },
    worker(i) {
      const w = getBook()!.workers[i];
      return w?.secret ? tempWho(w.secret, `Worker ${i + 1}`) : null;
    },
    async workerKeys(i) {
      const w = getBook()!.workers[i];
      return w ? { keys: newAccountKeys(C().token, big(w.root)), auditor: big(w.auditor) } : null;
    },
    fee: (rpc) => ensureFeeAccount(rpc),
    companyKeys: async () => ({ salt: crypto.getRandomValues(new Uint8Array(32)) }),
  };
}

const Ctx = createContext<Actors | null>(null);
export function ActorsProvider({ actors, children }: { actors: Actors; children: ReactNode }) {
  return <Ctx.Provider value={actors}>{children}</Ctx.Provider>;
}
// One shared object: a new one per render would re-run every effect that depends on it.
const TEMP = tempActors();
export function useActors(): Actors {
  return useContext(Ctx) ?? TEMP;
}
