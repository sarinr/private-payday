// Activity: every transaction of this payroll, newest first: what happened,
// who signed it, and a Stellar Expert link. Transactions this page sent are
// recorded as they land; the vault's events add what others did (joins and
// signatures from other devices, payments anyone made).
import { useEffect, useRef, useState } from "react";
import { fetchContractEvents, scValToNative, xdr } from "@payday/core";
import { getRpc } from "../lib/rpc.ts";
import { useBook } from "../lib/book.ts";
import { useActivity, type ActivityRow } from "../lib/activity.ts";
import { C } from "../lib/engine.ts";
import { Skel, Tx, short } from "./kit.tsx";

const decode = (b: string) => scValToNative(xdr.ScVal.fromXDR(b, "base64"));
type Row = Omit<ActivityRow, "account">;

function fromEvents(evs: Awaited<ReturnType<typeof fetchContractEvents>>, vault: string, names: Record<string, string>): Row[] {
  const rows: Row[] = [];
  const who = (a: string) => names[a] ?? short(a);
  for (const e of evs) {
    const t = e.topics.map(decode);
    const name = String(t[0]);
    if (e.contractId === vault) {
      if (name === "join_requested") rows.push({ what: `${who(String(t[2]))} asked to join`, by: who(String(t[2])), hash: e.txHash, ok: true, at: e.ledger });
      else if (name === "agreement_status") {
        const d = decode(e.data) as { status?: number };
        if (d.status === 1) rows.push({ what: `${who(String(t[2]))} signed`, by: who(String(t[2])), hash: e.txHash, ok: true, at: e.ledger });
        if (d.status === 2) rows.push({ what: `${who(String(t[2]))} declined`, by: who(String(t[2])), hash: e.txHash, ok: true, at: e.ledger });
      } else if (name === "plan_armed") rows.push({ what: "Payday set: every payment checked", by: "anyone (checked on chain)", hash: e.txHash, ok: true, at: e.ledger });
      else if (name === "plan_signed") rows.push({ what: "Payday prepared and signed", by: "the employer", hash: e.txHash, ok: true, at: e.ledger });
      else if (name === "plan_uploaded") rows.push({ what: "Prepared payments uploaded", by: "anyone", hash: e.txHash, ok: true, at: e.ledger });
      else if (name === "plan_paid") rows.push({ what: `Payments paid (${Number((decode(e.data) as { count?: unknown }).count ?? 0) || "some"})`, by: "whoever pressed Pay the team", hash: e.txHash, ok: true, at: e.ledger });
      else if (name === "item_settled") rows.push({ what: `${who(String(decode(e.data) && (decode(e.data) as { worker?: string }).worker))} paid`, by: "whoever pressed Pay the team", hash: e.txHash, ok: true, at: e.ledger });
    } else if (e.contractId === C().token) {
      if (name === "transfer" && names[String(t[1])] && String(t[1]) !== vault) rows.push({ what: `${who(String(t[1]))} sent privately to ${who(String(t[2]))}`, by: who(String(t[1])), hash: e.txHash, ok: true, at: e.ledger });
      if (name === "withdraw" && names[String(t[1])]) rows.push({ what: `${who(String(t[1]))} withdrew`, by: who(String(t[1])), hash: e.txHash, ok: true, at: e.ledger });
    }
  }
  const one = new Set<string>();
  return rows.filter((r) => (one.has(`${r.hash}:${r.what}`) ? false : (one.add(`${r.hash}:${r.what}`), true)));
}

/** A worker's own Activity: what this browser sent for the vault, and the worker's payments on chain. */
export function PayActivity({ open, onClose, vault, account }: { open: boolean; onClose: () => void; vault: string; account: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const mine = useActivity(vault, [account]);
  const [chainRows, setChainRows] = useState<Row[] | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void getRpc()
      .then((rpc) => fetchContractEvents(rpc, [vault]))
      .then((evs) => live && setChainRows(fromEvents(evs, vault, { [account]: "you" }).filter((r) => r.what.startsWith("you"))), () => live && setChainRows([]));
    return () => {
      live = false;
    };
  }, [open, vault, account]);
  const seen = new Set(mine.map((a) => a.hash));
  const rows: Row[] = [...mine, ...(chainRows ?? []).filter((r) => !seen.has(r.hash)).reverse()];
  return (
    <dialog ref={ref} className="drawer" aria-labelledby="pact-title" onClose={onClose} data-testid="activity-drawer">
      <button type="button" className="dlg-x" aria-label="Close activity" onClick={onClose}>
        <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 4l10 10M14 4 4 14" stroke="currentColor" strokeWidth="2.2" /></svg>
      </button>
      {open && (
        <aside className="panel panel-aside act-panel">
          <div className="panel-body">
            <h2 id="pact-title" className="h3">Activity</h2>
            {rows.length === 0 ? <p className="soft">{chainRows === null ? "\u00a0" : "Nothing yet."}</p> : (
              <ul className="activity">
                {rows.map((r, i) => (
                  <li key={`${r.hash}-${i}`}><span>{r.what.replace(/^you/, "You")}<small>Signed by {r.by}</small></span><Tx hash={r.hash} testid="activity-link" /></li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      )}
    </dialog>
  );
}

/** Activity, as a drawer over the page: opening it moves nothing. */
export function ActivityDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="drawer" aria-labelledby="act-title" onClose={onClose} data-testid="activity-drawer">
      <button type="button" className="dlg-x" aria-label="Close activity" onClick={onClose}>
        <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 4l10 10M14 4 4 14" stroke="currentColor" strokeWidth="2.2" /></svg>
      </button>
      {open && <Activity />}
    </dialog>
  );
}

export function Activity() {
  const book = useBook()!;
  const [chainRows, setChainRows] = useState<Row[] | null>(null);
  const vault = book.company?.vault;
  const mine = useActivity(vault);
  useEffect(() => {
    if (!vault) return;
    let live = true;
    const names: Record<string, string> = { [book.employer.address]: book.mode === "temp" ? "the employer" : "you" };
    book.team.forEach((m) => m.worker && (names[m.worker] = m.name));
    const load = async () => {
      try {
        const evs = await fetchContractEvents(await getRpc(), [vault, C().token]);
        if (live) setChainRows(fromEvents(evs, vault, names));
      } catch {
        /* the page's own rows still show */
      }
    };
    void load();
    const t = setInterval(load, 10_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [vault, book.team, book.employer.address, book.mode]);
  const seen = new Set(mine.map((a) => a.hash));
  const rows: Row[] = [...mine, ...(chainRows ?? []).filter((r) => !seen.has(r.hash)).reverse()];
  return (
    <aside className="panel panel-aside act-panel" aria-labelledby="act-title" data-testid="activity">
      <div className="panel-body">
        <h2 id="act-title" className="h3">Activity</h2>
        {rows.length === 0 && chainRows === null ? (
          <ul className="activity" aria-hidden="true"><li><span><Skel w={180} /><small><Skel w={120} /></small></span><Skel w={40} /></li></ul>
        ) : rows.length === 0 ? (
          <p className="soft">Nothing yet.</p>
        ) : (
          <ul className="activity">
            {rows.map((r, i) => (
              <li key={`${r.hash}-${i}`} className={r.ok ? "" : "bad"}>
                <span>
                  {r.what}
                  <small>Signed by {r.by}</small>
                </span>
                <Tx hash={r.hash} testid="activity-link" />
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
