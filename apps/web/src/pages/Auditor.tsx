// The auditor dashboard: opens access files from employers and shows what each company paid. No wallet,
// and nothing here can pay.
import { useEffect, useRef, useState } from "react";
import { VaultClient, auditMonth, fetchSettlementEvents, paymentRecords, type AuditCheck, type AuditMonth, type PaymentRecord } from "@payday/core";
import { NEW, NEW_CIRCLE } from "../config.ts";
import { AccessRefused, checkAccess, readAccessFile, type Access } from "../lib/access-file.ts";
import { addAudit, useAudits } from "../lib/audits.ts";
import { toCsv } from "../lib/csv.ts";
import { unit } from "../lib/engine.ts";
import { explain, type Problem } from "../lib/errors.ts";
import { openedMonths } from "../lib/months.ts";
import { getRpc } from "../lib/rpc.ts";
import { download } from "../lib/session.ts";
import { Menu } from "../components/Header.tsx";
import { Addr, Btn, Panel, PayrollHead, SkelPanel, Tx, money, monthName } from "../components/kit.tsx";
import { Go, useTitle } from "../components/ui.tsx";
import { MonthMenu } from "./payroll/Employer.tsx";

export function AuditorPage() {
  useTitle("Auditor");
  const open = useAudits();
  const [at, setAt] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const cur = open.find((a) => a.vault === at) ?? open.at(-1);
  if (!cur) {
    return (
      <div className="wrap narrow">
        <PayrollHead title="Auditor" sub="Read what a company paid, from the file its employer sent you." />
        <OpenFile onOpen={setAt} />
      </div>
    );
  }
  return (
    <div className="wrap" data-testid="auditor-home">
      <Company key={cur.vault} a={cur} menu={open.length > 1 ? <Menu label={cur.company} testid="audit-company" items={open.map((x) => ({ key: x.vault, text: x.company, radio: true, on: x === cur, act: () => setAt(x.vault) }))} /> : undefined} />
      {more ? <OpenFile onOpen={(v) => { setAt(v); setMore(false); }} /> : <p className="small"><Btn kind="link" onClick={() => setMore(true)} testid="access-more">Open another file</Btn></p>}
    </div>
  );
}

function OpenFile({ onOpen }: { onOpen: (vault: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setBad(null);
    try {
      const a = await checkAccess(await getRpc(), await readAccessFile(await file!.text(), password), [NEW, NEW_CIRCLE]);
      setPassword("");
      addAudit(a);
      onOpen(a.vault);
    } catch (e) {
      const p: Problem = explain(e);
      setBad(e instanceof AccessRefused ? e.message : `${p.message} ${p.next ?? ""}`);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <Panel title="Open an access file" testid="open-access" foot={bad ? <span className="err" role="alert" data-testid="access-refused">{bad}</span> : "The file stays in this page. A reload asks for it again."} action={<Btn type="submit" loading={busy} disabled={!file || !password} testid="access-read">Open</Btn>}>
        <div className="copy-row">
          <Btn kind="quiet" onClick={() => input.current?.click()}>Choose the file</Btn>
          <span className="soft">{file?.name ?? "No file chosen"}</span>
        </div>
        <input ref={input} type="file" accept="application/json,.json" className="vh" tabIndex={-1} aria-hidden="true" data-testid="access-file" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setBad(null); }} />
        <label className="lbl" htmlFor="access-open-pw">Password</label>
        <input id="access-open-pw" className="inp" type="password" autoComplete="off" value={password} onChange={(e) => { setPassword(e.target.value); setBad(null); }} data-testid="access-open-password" />
      </Panel>
    </form>
  );
}

const CHECK: Record<AuditCheck, string> = { chain: "On Stellar", total: "Month's total", unchecked: "Can't be checked" };

function Company({ a, menu }: { a: Access; menu?: React.ReactNode }) {
  const [months, setMonths] = useState<number[] | null>(null);
  const [live, setLive] = useState<PaymentRecord[] | null>(null);
  const [period, setPeriod] = useState<number | null>(null);
  const [m, setM] = useState<AuditMonth | null>(null);
  const [err, setErr] = useState<Problem | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let on = true;
    setErr(null);
    void (async () => {
      const rpc = await getRpc();
      const [runs, evs] = await Promise.all([openedMonths(new VaultClient(rpc, a.vault)), fetchSettlementEvents(rpc, a.vault, a.dep.contracts.token)]);
      if (!on) return;
      const funded = runs.filter((r) => r.status >= 2).map((r) => Number(r.period));
      setLive(paymentRecords(evs, a.vault, a.dep.contracts.token));
      setMonths(funded);
      setPeriod((p) => p ?? funded.at(-1) ?? null);
    })().catch((e) => on && setErr(explain(e)));
    return () => {
      on = false;
    };
  }, [a, tick]);
  useEffect(() => {
    if (!period || !live) return;
    let on = true;
    setM(null);
    setErr(null);
    void (async () => {
      const vc = new VaultClient(await getRpc(), a.vault);
      const [run, items] = await Promise.all([vc.run(period), vc.items(period)]);
      if (on) setM(auditMonth({ vault: a.vault, token: a.dep.contracts.token, auditorSecret: a.key, run, items, saved: a.records, live }));
    })().catch((e) => on && setErr(explain(e)));
    return () => {
      on = false;
    };
  }, [a, period, live, tick]);
  const u = unit(a.dep);
  const csv = () =>
    toCsv([
      ["Company", "Month", "Worker", `Amount (${u})`, "Transaction", "Checked"],
      ...m!.rows.map((r) => [a.company, monthName(m!.period), r.worker, r.amount === null ? "" : money(r.amount).replace(/,/g, ""), r.txHash ?? "", r.check ? CHECK[r.check] : "Can't be read"]),
    ]);
  return (
    <>
      <PayrollHead
        title={a.company}
        titleNode={period ? <MonthMenu months={months ?? []} current={period} onPick={setPeriod} /> : undefined}
        sub={<>{a.company} · <Addr id={a.vault} /></>}
        right={menu}
      />
      {err ? (
        <Panel title={err.message} testid="audit-failed" action={<Btn onClick={() => setTick((n) => n + 1)}>Try again</Btn>} />
      ) : months?.length === 0 ? (
        <Panel testid="audit-empty"><p className="soft">This company has not paid anyone yet.</p></Panel>
      ) : !m ? (
        <SkelPanel rows={3} table />
      ) : (
        <Panel
          title="Payments"
          testid="audit-month"
          foot={m.missing ? <b className="warn-t" data-testid="audit-missing">{`${m.missing} of ${m.rows.length} ${m.rows.length === 1 ? "payment" : "payments"} can't be read here.`} Ask the employer for a newer file.</b> : "This key can read salaries. It can't move money."}
          action={<Btn kind="quiet" onClick={() => download(`payday-${a.vault.slice(0, 6)}-${m.period}.csv`, csv(), "text/csv")} disabled={!m.rows.length} testid="audit-csv">Download CSV</Btn>}
        >
          {m.rows.length === 0 ? <p className="soft">Nobody was paid this month yet.</p> : (
            <div className="table-wrap" role="region" aria-label="Payments" tabIndex={0}>
              <table className="t fixed-t audit-t">
                <thead><tr><th scope="col">Worker</th><th scope="col">Paid, {u}</th><th scope="col">Checked by</th><th scope="col">Payment</th></tr></thead>
                <tbody>
                  {m.rows.map((r) => (
                    <tr key={r.agreementId} data-testid="audit-row">
                      <th scope="row"><Addr id={r.worker} /></th>
                      <td>{r.amount === null ? <span className="wait-t">Can't be read</span> : money(r.amount)}</td>
                      <td className={r.check === "unchecked" ? "wait-t" : undefined}>{r.check ? CHECK[r.check] : "—"}</td>
                      <td>{r.txHash ? <Tx hash={r.txHash} /> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr><th scope="row">{m.missing ? "Sum of these" : "Total"}</th><td colSpan={3} data-testid="audit-total">{money(m.sum)}</td></tr></tfoot>
              </table>
            </div>
          )}
          {m.unpaid > 0 && <p className="soft small">{m.unpaid} not paid yet.</p>}
          <p className="small"><Go to={`/verify/${a.vault}/${m.period}`}>Check this month</Go></p>
        </Panel>
      )}
    </>
  );
}
