// The payroll card (Home and Check) and the seven checks (Check only).
import { useCallback, useEffect, useRef, useState } from "react";
import { verifyAnyRun, type Check, type VerificationReport } from "@payday/core";
import { DEPLOYMENTS } from "../config.ts";
import { savedRun } from "../lib/saved-run.ts";
import { getRpc } from "../lib/rpc.ts";
import { explain, type Problem } from "../lib/errors.ts";
import { Addr, Btn, Skel, Tx, amountWith, monthName } from "./kit.tsx";
import { Cover, Mark } from "./ui.tsx";

export interface Verification {
  report: VerificationReport | null;
  arrived: Record<number, Check>;
  error: Problem | null;
  ms: number | null;
  retry: () => void;
}

export function useVerification(vault: string | null, period: number | null): Verification {
  const [arrived, setArrived] = useState<Record<number, Check>>({});
  const [report, setReport] = useState<VerificationReport | null>(null);
  const [error, setError] = useState<Problem | null>(null);
  const [ms, setMs] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const live = useRef(true);
  useEffect(() => {
    if (!vault || !period) return;
    live.current = true;
    setArrived({});
    setReport(null);
    setError(null);
    setMs(null);
    const t0 = performance.now();
    (async () => {
      try {
        const r = await verifyAnyRun(await getRpc(), DEPLOYMENTS, vault, period, savedRun(vault, period), (c) => {
          if (live.current) setArrived((a) => ({ ...a, [c.id]: c }));
        });
        if (live.current) {
          setMs(Math.round(performance.now() - t0));
          setReport(r);
        }
      } catch (e) {
        if (live.current) setError(explain(e));
      }
    })();
    return () => {
      live.current = false;
    };
  }, [vault, period, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { report, arrived, error, ms, retry };
}

const VERDICT: Record<VerificationReport["result"], { cls: string; word: string }> = {
  VERIFIED: { cls: "ok", word: "Verified" },
  FAILED: { cls: "bad", word: "Failed" },
  INCOMPLETE: { cls: "wait", word: "Not finished" },
  NO_RUN: { cls: "none", word: "No payroll run" },
  COULD_NOT_CHECK: { cls: "none", word: "Could not check" },
};

/** Verdict bar and the worker table. `payments` adds the Payment column (Check page). */
export function RunCard({ v, payments }: { v: Verification; payments?: boolean }) {
  const { report, error, retry } = v;
  if (error || report?.result === "COULD_NOT_CHECK") {
    return (
      <section className="card" data-testid="result" data-result="COULD_NOT_CHECK" aria-label="Payroll check">
        <div className="verdict-bar none"><strong>Could not check</strong></div>
        <div className="card-pad">
          <p className="soft">Stellar testnet did not answer, so nothing was concluded. A failed read never counts as a failed check.</p>
          <p style={{ marginTop: 16 }}><Btn kind="quiet" onClick={retry}>Check again</Btn></p>
        </div>
      </section>
    );
  }
  if (!report) {
    return (
      <section className="card" aria-busy="true" aria-label="Payroll check">
        <div className="verdict-bar none" data-testid="loading" role="status"><strong>Checking…</strong><span><Skel w={180} /></span></div>
        <div className="table-wrap" aria-hidden="true">
          <table className="t fixed-t run-t">
            <thead><tr><th scope="col">Worker</th><th scope="col">Salary</th><th scope="col">Paid in full</th>{payments && <th scope="col">Payment</th>}</tr></thead>
            <tbody>{[0, 1, 2, 3, 4].map((i) => <tr key={i}><th scope="row"><Skel w={90} /></th><td><Cover label="Hidden salary" /></td><td><Skel w={40} /></td>{payments && <td><Skel w={40} /></td>}</tr>)}</tbody>
            <tfoot><tr><th scope="row">Total</th><td colSpan={payments ? 3 : 2}><Skel w={140} /></td></tr></tfoot>
          </table>
        </div>
      </section>
    );
  }
  const d = VERDICT[report.result];
  const run = report.run;
  return (
    <section className="card" aria-label="Payroll check">
      <div className={`verdict-bar ${d.cls}`} data-testid="result" data-result={report.result}>
        <strong>{d.word}</strong>
        <span>{report.company?.name ?? "Unknown company"}, {monthName(report.period)}</span>
      </div>
      {report.message && <p className="card-pad soft">{report.message}</p>}
      {run ? (
        <div className="table-wrap" role="region" aria-label="Workers in this payroll" tabIndex={0}>
          <table className="t fixed-t run-t">
            <caption className="vh">Workers in this payroll. Salaries are hidden.</caption>
            <thead>
              <tr>
                <th scope="col">Worker</th>
                <th scope="col">Salary</th>
                <th scope="col">Paid in full</th>
                {payments && <th scope="col">Payment</th>}
              </tr>
            </thead>
            <tbody>
              {report.items.map((it) => (
                <tr key={it.agreementId}>
                  <th scope="row"><Addr id={it.worker} /></th>
                  <td><Cover label="Hidden salary" /></td>
                  <td className={it.match === null ? "wait-t" : it.match ? "ok-t" : "bad-t"}>{it.match === null ? "Not yet" : it.match ? "Yes" : "No"}</td>
                  {payments && <td>{it.transferTx ? <Tx hash={it.transferTx} /> : "None"}</td>}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td colSpan={payments ? 3 : 2} data-testid="total">{amountWith(run.total, report.asset)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <p className="card-pad soft">This vault has no run for that month.</p>
      )}
    </section>
  );
}

/** Short names for the seven checks; docs/ARCHITECTURE.md (Verification) gives their exact meaning. */
export const CHECK_LABEL: Record<number, string> = {
  1: "Runs the published contract",
  2: "Payment proofs are checked on Stellar",
  3: "Every worker signed their salary",
  4: "The salaries add up to the locked total",
  5: "Each payment equals the signed salary",
  6: "The money reached the workers",
  7: "Nobody was left out",
};

export function ChecksList({ v }: { v: Verification }) {
  const { report, arrived } = v;
  const done = report !== null || v.error !== null;
  const all = [1, 2, 3, 4, 5, 6, 7].map((id) => report?.checks.find((c) => c.id === id) ?? arrived[id]);
  const passed = all.filter((c) => c?.status === "passed").length;
  return (
    <section aria-labelledby="checks-title" className="checks2">
      <h2 id="checks-title">{done ? `${passed} of 7 checks passed` : "Checking…"}</h2>
      <ul data-testid="checks">
        {all.map((c, i) => {
          const id = i + 1;
          const kind = !c ? (done ? "skip" : "checking") : c.status === "passed" ? "ok" : c.status === "failed" ? "bad" : c.status === "incomplete" ? "wait" : "skip";
          return (
            <li key={id} className={kind} data-check={id}>
              <Mark kind={kind} />
              <span>{CHECK_LABEL[id]}</span>
              {c && c.status !== "passed" && <small>{c.detail}</small>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
