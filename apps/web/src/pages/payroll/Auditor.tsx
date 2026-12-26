// Auditor: every salary the vault paid, read with the company auditor key.
// The key can read salaries; it cannot move money, and it cannot read what a
// worker later sends privately (each worker has their own auditor key).
import { useEffect, useState } from "react";
import { decryptForAuditor, fetchRunEvents, type AuditRow } from "@payday/core";
import { useBook } from "../../lib/book.ts";
import { getRpc } from "../../lib/rpc.ts";
import { C, unit } from "../../lib/engine.ts";
import { Addr, Btn, Panel, PayrollHead, Skel, Tx, money, monthName } from "../../components/kit.tsx";
import { useTitle } from "../../components/ui.tsx";
import { download } from "../../lib/session.ts";

export function AuditorView() {
  const book = useBook()!;
  useTitle("Auditor view");
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const rpc = await getRpc();
        const evs = await fetchRunEvents(rpc, book.company!.vault, C().token);
        const r = decryptForAuditor(evs, book.company!.vault, C().token, BigInt("0x" + book.company!.auditorSecret!));
        if (live) setRows(r);
      } catch (e) {
        if (live) setErr(String((e as Error).message));
      }
    })();
    return () => {
      live = false;
    };
  }, [book.company]);
  const name = (a: string) => book.team.find((m) => m.worker === a)?.name;
  const total = (rows ?? []).reduce((a, r) => a + r.amount, 0n);
  const csv = () => ["worker,amount,transaction", ...(rows ?? []).map((r) => `${r.to},${money(r.amount).replace(/,/g, "")},${r.txHash}`)].join("\n");
  return (
    <div className="wrap">
      <PayrollHead title={monthName(book.period ?? 202612)} sub={book.company?.name} />
      <Panel
        title="All salaries"
        testid="auditor"
        foot="This key can read salaries. It can't move money."
        action={<Btn kind="quiet" onClick={() => download(`salaries-${book.company!.vault.slice(0, 6)}.csv`, csv(), "text/csv")} disabled={!rows?.length} testid="csv">Download CSV</Btn>}
      >
        {!rows && !err && (
          <div className="table-wrap" role="status" aria-label="Loading" data-testid="loading">
            <table className="t fixed-t aud-t" aria-hidden="true">
              <thead><tr><th scope="col">Worker</th><th scope="col">Paid, {unit()}</th><th scope="col">Payment</th></tr></thead>
              <tbody>{book.team.filter((m) => m.agreementId).map((m) => <tr key={m.agreementId}><th scope="row">{m.name}</th><td><Skel w={90} /></td><td><Skel w={40} /></td></tr>)}</tbody>
              <tfoot><tr><th scope="row">Total</th><td colSpan={2}><Skel w={110} /></td></tr></tfoot>
            </table>
          </div>
        )}
        {err && <p className="err">{err}</p>}
        {rows && rows.length === 0 && <p className="soft">No payments yet.</p>}
        {rows && rows.length > 0 && (
          <div className="table-wrap" role="region" aria-label="Salaries" tabIndex={0}>
            <table className="t fixed-t aud-t">
              <thead><tr><th scope="col">Worker</th><th scope="col">Paid, {unit()}</th><th scope="col">Payment</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.txHash + r.to}>
                    <th scope="row">{name(r.to) ?? <Addr id={r.to} />}</th>
                    <td>{money(r.amount)}</td>
                    <td><Tx hash={r.txHash} /></td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><th scope="row">Total</th><td colSpan={2}>{money(total)}</td></tr></tfoot>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
