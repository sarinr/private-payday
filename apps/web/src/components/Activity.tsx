// Activity: every transaction of this payroll, newest first: what happened,
// who signed it, and a Stellar Expert link. Transactions this page sent are
// recorded as they land; the vault's events add what others did (joins and
// signatures from other devices, payments anyone made).
import { useEffect, useState } from "react";
import { fetchContractEvents, scValToNative, xdr } from "@payday/core";
import { getRpc } from "../lib/rpc.ts";
import { useBook, type ActivityRow } from "../lib/book.ts";
import { C } from "../lib/engine.ts";
import { Tx, short } from "./kit.tsx";

const decode = (b: string) => scValToNative(xdr.ScVal.fromXDR(b, "base64"));

function fromEvents(evs: Awaited<ReturnType<typeof fetchContractEvents>>, vault: string, names: Record<string, string>): ActivityRow[] {
  const rows: ActivityRow[] = [];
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
      } else if (name === "plan_armed") rows.push({ what: "Payday set", by: "anyone (checked on chain)", hash: e.txHash, ok: true, at: e.ledger });
      else if (name === "item_settled") rows.push({ what: `${who(String(decode(e.data) && (decode(e.data) as { worker?: string }).worker))} paid`, by: "whoever pressed Pay the team", hash: e.txHash, ok: true, at: e.ledger });
    } else if (e.contractId === C().token) {
      if (name === "transfer" && names[String(t[1])] && String(t[1]) !== vault) rows.push({ what: `${who(String(t[1]))} sent privately to ${who(String(t[2]))}`, by: who(String(t[1])), hash: e.txHash, ok: true, at: e.ledger });
      if (name === "withdraw" && names[String(t[1])]) rows.push({ what: `${who(String(t[1]))} withdrew`, by: who(String(t[1])), hash: e.txHash, ok: true, at: e.ledger });
    }
  }
  return rows;
}

export function Activity() {
  const book = useBook()!;
  const [chainRows, setChainRows] = useState<ActivityRow[]>([]);
  const vault = book.company?.vault;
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
  const seen = new Set(book.activity.map((a) => a.hash));
  const rows = [...book.activity, ...chainRows.filter((r) => !seen.has(r.hash)).reverse()];
  return (
    <aside className="panel panel-aside act-panel" aria-labelledby="act-title" data-testid="activity">
      <div className="panel-body">
        <h2 id="act-title" className="h3">Activity</h2>
        {rows.length === 0 ? (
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
