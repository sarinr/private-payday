import { useEffect, useState } from "react";
import { formatAmount, verifyRun, type VerificationReport } from "@payday/core";
import { CHEAT, DEPLOYMENT, OFFICIAL, accountLink, contractLink, savedRun, txLink } from "../config.ts";
import { getRpc } from "../lib/rpc.ts";
import { navigate } from "../lib/router.ts";
import { CheatButton } from "../components/CheatButton.tsx";

const MARK: Record<string, { text: string; cls: string }> = {
  passed: { text: "Passed", cls: "ok" },
  failed: { text: "Failed", cls: "bad" },
  incomplete: { text: "Not yet", cls: "wait" },
  not_checked: { text: "Not checked", cls: "skip" },
};

const short = (s: string) => `${s.slice(0, 6)}…${s.slice(-4)}`;

function Result({ r }: { r: VerificationReport }) {
  const cls = r.result === "VERIFIED" ? "ok" : r.result === "FAILED" ? "bad" : "wait";
  return (
    <div className={`result ${cls}`} data-testid="result">
      <div className="label">{r.label}</div>
      {r.run && (
        <div className="facts">
          <span><b>{r.run.settled}/{r.run.rosterLen}</b> paid</span>
          <span><b>{r.items.filter((i) => i.match).length}/{r.run.rosterLen}</b> match agreements</span>
          <span>{r.checks.find((c) => c.id === 4)?.status === "passed" ? "fully funded" : "not fully funded"}</span>
          <span><b>{Math.max(0, r.run.rosterLen - r.run.settled - r.run.reclaimed)}</b> outstanding</span>
        </div>
      )}
    </div>
  );
}

export function VerifyPage({ vault, period }: { vault: string; period: number }) {
  const [report, setReport] = useState<VerificationReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [startedAt] = useState(() => Date.now());
  const [seconds, setSeconds] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    setReport(null);
    setError(null);
    (async () => {
      try {
        const rpc = await getRpc();
        const r = await verifyRun(rpc, DEPLOYMENT, vault, period, savedRun(vault, period));
        if (live) {
          setReport(r);
          setSeconds(Math.round((Date.now() - startedAt) / 100) / 10);
        }
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    })();
    return () => {
      live = false;
    };
  }, [vault, period, startedAt]);

  const isOfficial = vault === OFFICIAL.vault && period === OFFICIAL.period;
  const isCheatRun = vault === CHEAT.vault && period === CHEAT.period;

  return (
    <section className="verify">
      <h1>Was every worker paid what they agreed?</h1>
      <p className="lead">
        This page checks one payroll run on Stellar testnet, live in your browser, straight from the blockchain. It never sees a salary.
        {isOfficial && " This is the official demo run."}
        {isCheatRun && " This demo run is deliberately left unpaid for one worker, for the \"Try to cheat\" button."}
      </p>
      <p className="meta">
        Vault <a href={contractLink(vault)} target="_blank" rel="noreferrer">{short(vault)}</a>, period {period}
      </p>

      {!report && !error && <p className="loading" data-testid="loading">Checking the run on Stellar testnet…</p>}
      {error && <p className="error">Could not check this run: {error}</p>}

      {report && (
        <>
          <Result r={report} />
          <dl className="details">
            {report.company && (
              <>
                <dt>Company</dt>
                <dd>
                  {report.company.name}, employer <a href={accountLink(report.company.employer)} target="_blank" rel="noreferrer">{short(report.company.employer)}</a>
                </dd>
                <dt>Reclaim delay</dt>
                <dd data-testid="reclaim">
                  {report.company.reclaimDelaySecs} s
                  {report.company.reclaimDelayNote === "demo setting" && " (demo setting)"}
                </dd>
              </>
            )}
            {report.run && (
              <>
                <dt>Run</dt>
                <dd>
                  {report.run.status}
                  {report.run.overdue && <span className="badge bad">overdue</span>}
                </dd>
                <dt>Payroll total</dt>
                <dd>{formatAmount(report.run.total, report.asset)} (public by design; each salary stays hidden)</dd>
                {report.run.reopened > 0 && (
                  <>
                    <dt>Reopened</dt>
                    <dd data-testid="reopened">{report.run.reopened} time(s) after a cancel</dd>
                  </>
                )}
              </>
            )}
          </dl>

          <h2>The seven checks</h2>
          <ol className="checks">
            {report.checks.map((c) => (
              <li key={c.id} className={MARK[c.status]!.cls}>
                <span className="mark">{MARK[c.status]!.text}</span>
                <span className="name">{c.name}</span>
                <span className="detail">{c.detail}</span>
              </li>
            ))}
          </ol>

          {report.items.length > 0 && (
            <>
              <h2>Workers</h2>
              <p className="hint">No amounts are shown. Your browser does not know them either.</p>
              <table className="workers">
                <thead>
                  <tr><th>#</th><th>Worker</th><th>Status</th><th>Match check</th><th>Payment</th></tr>
                </thead>
                <tbody>
                  {report.items.map((i) => (
                    <tr key={i.agreementId}>
                      <td>{i.agreementId}</td>
                      <td><a href={accountLink(i.worker)} target="_blank" rel="noreferrer">{short(i.worker)}</a></td>
                      <td>{i.status}</td>
                      <td>{i.match === null ? "not paid yet" : i.match ? "match" : "NO MATCH"}</td>
                      <td>
                        {i.transferTx ? (
                          <a href={txLink(i.transferTx)} target="_blank" rel="noreferrer">
                            transaction{i.transferSource === "saved copy" ? " (from saved copy)" : ""}
                          </a>
                        ) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {seconds !== null && <p className="hint">Checked in {seconds} s by your browser, from Stellar RPC.</p>}
        </>
      )}

      <CheatButton />
      {!isCheatRun && (
        <p className="hint">
          The "Try to cheat" button targets a separate demo run that still has an unpaid worker:{" "}
          <a href={`/verify/${CHEAT.vault}/${CHEAT.period}`} onClick={(e) => { e.preventDefault(); navigate(`/verify/${CHEAT.vault}/${CHEAT.period}`); }}>see that run</a>.
        </p>
      )}
    </section>
  );
}
