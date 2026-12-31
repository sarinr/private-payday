// One action at a time per panel: busy state, current step and error. After a signed transaction whose
// result is unknown, the chain is asked before any error is shown.
import { useCallback, useEffect, useRef, useState } from "react";
import { isTransient, type Rpc } from "@payday/core";
import { sentCount } from "./activity.ts";
import { explain, type Problem } from "./errors.ts";
import { clearProblem, showProblem, useProblem, type Shown } from "./problem.ts";
import { getRpc } from "./rpc.ts";
import { shared } from "./flight.ts";

export interface Job {
  scope: string;
  /** The current step's text while running, else null. */
  busy: string | null;
  /** Long actions show their step in the panel footer. */
  long: boolean;
  problem: Shown | null;
  /** `retry`: the work checks the chain before each step, so "Try again" is always safe. */
  /** `key`: one run per key in the tab; a remount or a second press follows the run already going. */
  run: (first: string, fn: (step: (s: string) => void) => Promise<void>, opts?: { long?: boolean; retry?: boolean; key?: string }) => Promise<boolean>;
  clear: () => void;
}

interface Unsettled {
  hash: string;
  until: number;
}

/** What to say about a signed transaction whose result the page did not see: the chain is asked first. */
export async function settledProblem(outcome: () => ReturnType<Rpc["outcome"]>, u: Unsettled, p: Problem): Promise<Problem> {
  const o = await outcome().catch(() => null);
  if (o === "SUCCESS") return { message: "That transaction went through, but the page lost the connection after it.", next: "Try again to finish this step. Nothing is sent twice.", details: p.details, sent: "yes", retry: true };
  if (o === "NOT_SENT") return { ...p, message: "Stellar testnet did not take the transaction. Nothing was sent.", next: "Try again.", sent: "no", retry: true };
  if (o === "FAILED") return { ...p, message: "The transaction failed on Stellar testnet, so nothing changed.", next: "Try again.", sent: "yes", retry: true };
  // Not sent again from here: only the question is repeated.
  return { message: "We can't tell yet whether the transaction went through: Stellar testnet did not answer.", next: "Check again in a minute.", details: `${u.hash}\n${p.details}`, sent: "unknown", retry: true, retryText: "Check again" };
}

/** An error after a transaction that was confirmed: never "nothing was sent". */
export const afterSent = (p: Problem): Problem => ({ ...p, message: "The last transaction went through, but Stellar testnet did not answer after it.", next: "Try again: the page goes on from what is on Stellar.", sent: "yes", retry: true });

let seq = 0;
export function useJob(scope?: string): Job {
  const id = useRef(scope ?? `job${++seq}`).current;
  const [busy, setBusy] = useState<string | null>(null);
  const [long, setLong] = useState(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const problem = useProblem(id);
  const run = useCallback<Job["run"]>(
    async (first, fn, opts) => {
      clearProblem();
      setBusy(first);
      setLong(!!opts?.long);
      const step = (s: string) => live.current && setBusy(s);
      const idle = () => {
        if (!live.current) return;
        setBusy(null);
        setLong(false);
      };
      const before = sentCount();
      try {
        await (opts?.key ? shared(opts.key, step, fn) : fn(step));
        return true;
      } catch (e) {
        const u = (e as { unsettledTx?: Unsettled })?.unsettledTx;
        const why = explain(e);
        const again = () => void run(first, fn, opts);
        const show = (p: Problem, retry: () => void) => {
          if (live.current && !p.cancelled) showProblem({ scope: id, p, retry: p.retry ? retry : undefined });
        };
        if (u) {
          const ask = async () => {
            clearProblem();
            step("Checking on Stellar whether it went through…");
            const p = await settledProblem(() => getRpc().then((rpc) => rpc.outcome(u.hash, u.until)), u, why);
            show(p, p.sent === "unknown" ? () => void ask().finally(idle) : again);
          };
          await ask();
          return false;
        }
        const p = sentCount() > before && isTransient(e) ? afterSent(why) : why;
        show(opts?.retry && !p.declined ? { ...p, retry: true } : p, again);
        return false;
      } finally {
        idle();
      }
    },
    [id],
  );
  return { scope: id, busy, long, problem, run, clear: () => clearProblem(id) };
}

/** Runs a non-essential step after a confirmed transaction: its failure is never shown as a failed action. */
export async function quietly<T>(p: Promise<T> | (() => Promise<T>)): Promise<T | undefined> {
  try {
    return await (typeof p === "function" ? p() : p);
  } catch {
    return undefined;
  }
}
