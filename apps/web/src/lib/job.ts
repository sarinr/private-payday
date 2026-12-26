// One action at a time per panel: its busy state, its current step (long
// actions show it in the panel's footer note), and its error (one for the
// whole app). After a signed transaction whose result is unknown, the chain
// is asked before any error is shown.
import { useCallback, useEffect, useRef, useState } from "react";
import { explain } from "./errors.ts";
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

/** Waits for a signed transaction's outcome: true if it was included. */
async function landed(u: { hash: string; until: number }, step: (s: string) => void): Promise<boolean> {
  const rpc = await getRpc();
  step("Checking on Stellar whether it went through…");
  for (;;) {
    const s = await rpc.txStatus(u.hash).catch(() => "NOT_FOUND" as const);
    if (s === "SUCCESS") return true;
    if (s === "FAILED" || Math.floor(Date.now() / 1000) > u.until + 10) return false;
    await new Promise((r) => setTimeout(r, 4000));
  }
}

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
      try {
        await (opts?.key ? shared(opts.key, step, fn) : fn(step));
        return true;
      } catch (e) {
        const u = (e as { unsettledTx?: { hash: string; until: number } })?.unsettledTx;
        let p = explain(e);
        if (u) {
          const ok = await landed(u, step).catch(() => null);
          p = ok
            ? { message: "That transaction went through, but the page lost the connection after it.", next: "Try again to finish this step. Nothing is sent twice.", details: p.details, sent: "yes", retry: true }
            : ok === false
              ? { ...p, message: "Stellar testnet did not take the transaction. Nothing was sent.", next: "Try again.", sent: "no", retry: true }
              : p;
        }
        if (opts?.retry && !p.declined) p = { ...p, retry: true };
        if (live.current && !p.cancelled) showProblem({ scope: id, p, retry: p.retry ? () => void run(first, fn, opts) : undefined });
        return false;
      } finally {
        if (live.current) {
          setBusy(null);
          setLong(false);
        }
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
