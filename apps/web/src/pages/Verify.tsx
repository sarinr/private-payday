import { useCallback, useEffect, useRef, useState } from "react";
import { CHECK_NAMES, formatAmount, monthName, verifyAnyRun, type Check, type VerificationReport } from "@payday/core";
import { CHEAT, CIRCLE, DEPLOYMENTS, OFFICIAL, accountLink, contractLink, savedRun, txLink } from "../config.ts";
import { getRpc } from "../lib/rpc.ts";
import { explain, type Problem } from "../lib/errors.ts";
import { CheatBand } from "../components/CheatButton.tsx";
import { Cover, Go, Mark, Out, ProblemBox, useTitle } from "../components/ui.tsx";

const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;

/** Plain names for the seven checks. */
const PLAIN: Record<number, string> = {
  1: "Contract code",
  2: "Proof checking",
  3: "Signatures",
  4: "Money locked first",
  5: "Paid equals agreed",
  6: "Money moved",
  7: "Nobody left out",
};

function passedText(c: Check, r: VerificationReport | null): string {
  const n = r?.run?.rosterLen ?? 0;
  switch (c.id) {
    case 1: return "The vault runs the published code and came from the published factory";
    case 2: return "The token, verifier and its keys match the deployment, and no one can change the keys";
    case 3: return `${n} of ${n} workers accepted their salary`;
    case 4: return n ? "The amount locked equals the sum of the hidden salaries" : "Nobody on the list, nothing to lock";
    case 5: return `${r?.items.filter((i) => i.match).length ?? 0} of ${n} payments match the signed agreements`;
    case 6: return `${r?.items.filter((i) => i.transferTx).length ?? 0} token transfers went from the vault to the workers${c.source === "saved copy" ? " (read from the saved copy of the run)" : ""}`;
    case 7: return `${r?.run?.settled ?? 0} of ${n} paid, none outstanding`;
  }
  return c.detail;
}

const STATUS: Record<Check["status"], { cls: "ok" | "bad" | "wait" | "skip"; word: string }> = {
  passed: { cls: "ok", word: "Passed" },
  failed: { cls: "bad", word: "Failed" },
  incomplete: { cls: "wait", word: "Not yet" },
  not_checked: { cls: "skip", word: "Not checked" },
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Checks({ arrived, report, done }: { arrived: Record<number, Check>; report: VerificationReport | null; done: boolean }) {
  return (
    <ul className="checks" data-testid="checks">
      {[1, 2, 3, 4, 5, 6, 7].map((id) => {
        const c = report?.checks.find((x) => x.id === id) ?? arrived[id];
        if (!c) {
          const why = !done ? "Reading from Stellar testnet" : report?.result === "NO_RUN" ? "No run to check" : report?.result === "COULD_NOT_CHECK" ? "Stellar RPC did not answer" : "Not reached";
          return (
            <li key={id} className={done ? "skip" : "checking"} data-check={id}>
              <Mark kind={done ? "skip" : "checking"} />
              <b>{PLAIN[id]}</b>
              <span>{why}</span>
              <em>{done ? "Not checked" : "Checking"}</em>
            </li>
          );
        }
        const st = STATUS[c.status];
        return (
          <li key={id} className={st.cls} data-check={id} title={CHECK_NAMES[id]}>
            <Mark kind={st.cls} />
            <b>{PLAIN[id]}</b>
            <span>{c.status === "passed" ? passedText(c, report) : cap(c.detail)}</span>
            <em>{st.word}</em>
          </li>
        );
      })}
    </ul>
  );
}

const VERDICT: Record<VerificationReport["result"], { cls: string; word: string }> = {
  VERIFIED: { cls: "", word: "Verified" },
  FAILED: { cls: "failed", word: "Failed" },
  INCOMPLETE: { cls: "incomplete", word: "Not finished" },
  NO_RUN: { cls: "no-run", word: "No payroll run" },
  COULD_NOT_CHECK: { cls: "unknown", word: "Could not check" },
};

function RunSheet({ report, error, ms, retry }: { report: VerificationReport | null; error: Problem | null; ms: number | null; retry: () => void }) {
  if (error) {
    return (
      <section className="sheet" aria-label="Payroll check" data-testid="result">
        <div className="verdict unknown"><b>Could not check</b></div>
        <ProblemBox p={error} />
        <div className="act"><p>Nothing was concluded about this payroll.</p><button className="btn" onClick={retry}>Check again</button></div>
      </section>
    );
  }
  if (!report) {
    return (
      <section className="sheet" aria-label="Payroll check" aria-busy="true">
        <div className="verdict checking" data-testid="loading" role="status"><b>Checking…</b><span>Reading Stellar testnet in your browser</span></div>
        <div className="empty">The verdict appears when all seven checks are done.</div>
      </section>
    );
  }
  const v = VERDICT[report.result];
  const six = report.label.includes("6 of 7");
  const run = report.run;
  const unit = report.asset;
  return (
    <section className="sheet" aria-label="Payroll check">
      <div className={`verdict ${v.cls}`} data-testid="result" data-result={report.result} data-ms={ms ?? undefined}>
        <b>{v.word}{six ? ", 6 of 7 checks" : ""}</b>
        <span>Checked just now in your browser{ms !== null ? ` in ${(ms / 1000).toFixed(1)} s` : ""}</span>
        {report.message && <p>{report.message}</p>}
        {six && <p>Payment events are older than Stellar RPC keeps, and there is no saved copy of this run, so "Money moved" was not checked.</p>}
      </div>
      <dl className="meta">
        <div><dt>Company</dt><dd>{report.company?.name ?? "Unknown"}</dd></div>
        <div><dt>Payroll month</dt><dd>{monthName(report.period)}</dd></div>
        <div><dt>Workers paid</dt><dd>{run ? `${run.settled} of ${run.rosterLen}` : "None"}</dd></div>
        <div><dt>Vault</dt><dd><Out href={contractLink(report.vault)}>{short(report.vault)}</Out></dd></div>
        {report.company && (
          <div><dt>Employer</dt><dd><Out href={accountLink(report.company.employer)}>{short(report.company.employer)}</Out></dd></div>
        )}
        {report.company && (
          <div><dt>Reclaim delay</dt><dd data-testid="reclaim">{report.company.reclaimDelaySecs} s{report.company.reclaimDelayNote ? ` (${report.company.reclaimDelayNote})` : ""}</dd></div>
        )}
        {run && run.reopened > 0 && <div><dt>Reopened</dt><dd data-testid="reopened">{run.reopened} time(s) after a cancel</dd></div>}
        {run?.overdue && <div><dt>Pay by</dt><dd>Passed, and the run is not closed</dd></div>}
      </dl>
      {report.result === "COULD_NOT_CHECK" && report.problem && (
        <>
          <ProblemBox p={{ message: "Stellar RPC did not answer, so nothing was concluded.", next: "Try again in a minute.", details: `${report.problem.what}: ${report.problem.error}` }} />
          <div className="act"><p>A failed read never counts as a failed check.</p><button className="btn" onClick={retry}>Check again</button></div>
        </>
      )}
      {run && (
        <div className="table-wrap" role="region" aria-label="Workers in this run" tabIndex={0}>
          <table className="workers">
            <caption className="vh">Workers in this run. Salaries are hidden.</caption>
            <thead><tr><th scope="col">Worker</th><th scope="col">Salary</th><th scope="col">Paid what was agreed</th><th scope="col" className="hide">Payment</th></tr></thead>
            <tbody>
              {report.items.map((it) => (
                <tr key={it.agreementId}>
                  <td><Out href={accountLink(it.worker)}>{short(it.worker)}</Out></td>
                  <td><Cover label="Hidden salary" /></td>
                  <td className={it.match === null ? "pay" : it.match ? "ok" : "bad"}>{it.match === null ? "Not paid yet" : it.match ? "Yes" : "No"}</td>
                  <td className="hide">{it.transferTx ? <Out href={txLink(it.transferTx)}>View</Out> : "None"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td>Total</td><td colSpan={2} data-testid="total">{formatAmount(run.total, unit)}</td><td className="hide" /></tr>
            </tfoot>
          </table>
        </div>
      )}
      {run && <p className="note">The total is public by design. Each salary stays hidden.</p>}
    </section>
  );
}

export function VerifyPage({ vault, period }: { vault: string; period: number }) {
  const isOfficial = vault === OFFICIAL.vault && period === OFFICIAL.period;
  const isCheatRun = vault === CHEAT.vault && period === CHEAT.period;
  const circleMonths = vault === CIRCLE.runs.vault ? CIRCLE.runs.periods : [];
  useTitle(isOfficial ? "Check the demo payroll" : `Payroll check, ${monthName(period)}`);
  const [arrived, setArrived] = useState<Record<number, Check>>({});
  const [report, setReport] = useState<VerificationReport | null>(null);
  const [error, setError] = useState<Problem | null>(null);
  const [ms, setMs] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const live = useRef(true);

  useEffect(() => {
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
  const done = report !== null || error !== null;

  return (
    <>
      <div className="wrap hero">
        <div>
          <h1>{isOfficial ? "Prove payroll was paid without showing salaries" : `Payroll check for ${monthName(period)}`}</h1>
          <p className="say">
            {isOfficial
              ? "Your team can check that everyone got what they agreed. The amounts stay covered."
              : isCheatRun
                ? "This demo run is left unpaid for one worker on purpose, for the short payment below."
                : "Anyone can run these checks. The amounts stay covered."}
          </p>
          <div className="row">
            <Go to="/guest" className="btn">Run a test payroll</Go>
            <a href="#cheat" className="btn quiet">Try to underpay someone</a>
          </div>
          {isOfficial && (
            <p className="aside" data-testid="circle-link">
              <Go to={`/verify/${CIRCLE.runs.vault}/${CIRCLE.runs.periods[0]}`}>See a two-month payroll in Circle testnet USDC</Go>
            </p>
          )}
          {circleMonths.length > 0 && (
            <p className="aside" data-testid="circle-months">
              Paid in Circle testnet USDC. Months:{" "}
              {circleMonths.map((p, i) => (
                <span key={p}>
                  {i > 0 && " · "}
                  {p === period ? <b aria-current="page">{monthName(p)}</b> : <Go to={`/verify/${vault}/${p}`}>{monthName(p)}</Go>}
                </span>
              ))}
            </p>
          )}
          <div className="key"><Cover label="Example of a hidden amount" /><span>A covered amount. This page can check it but cannot read it.</span></div>
        </div>
        <RunSheet report={report} error={error} ms={ms} retry={retry} />
      </div>
      <CheatBand />
      <section className="wrap" style={{ paddingTop: 60, paddingBottom: 30 }} aria-labelledby="checked">
        <h2 id="checked">What was checked</h2>
        <Checks arrived={arrived} report={report} done={done} />
      </section>
    </>
  );
}
