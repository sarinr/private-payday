// A worker sees only their own pay: the offer to sign, then My pay with
// Send privately, Withdraw and Prove my salary.
import { useEffect, useState } from "react";
import { fetchContractEvents, incomingPayments, makeSalaryProof, withdrawableBalance, withdrawToSelf, sendPrivately, type Rpc } from "@payday/core";
import type { KeyPair } from "stellar-confidential-token-sdk";
import { useBook } from "../../lib/book.ts";
import { useActors } from "../../lib/actors.tsx";
import { getRpc } from "../../lib/rpc.ts";
import { useJob } from "../../lib/job.ts";
import { setView } from "../../lib/view.ts";
import { workerProvers } from "../../prover/client.ts";
import { download } from "../../lib/session.ts";
import { C, dep, declineOfferAs, signOffer, unit, workerOffers, type OfferView, type Who } from "../../lib/engine.ts";
import { logActivity } from "../../lib/book.ts";
import { Addr, Btn, Panel, PayrollHead, Tx, Wait, money, monthName, parseMoney } from "../../components/kit.tsx";
import { ProblemBox, useTitle } from "../../components/ui.tsx";

interface Pay {
  balance: bigint | null;
  rows: { hash: string; from: string; amount: bigint }[];
}

async function readPay(rpc: Rpc, address: string, keys: KeyPair): Promise<Pay> {
  const evs = await fetchContractEvents(rpc, [C().token]);
  const inc = incomingPayments(evs, C().token, address, keys.vk);
  let balance: bigint | null = null;
  try {
    balance = (await withdrawableBalance(rpc, C().token, address, keys, evs)).total;
  } catch {
    balance = null;
  }
  return { balance, rows: inc.map((p) => ({ hash: p.txHash, from: p.from, amount: p.amount })) };
}

/** An offer to sign or decline (also the Join flow's second screen). */
export function OfferCard({ company, offer, onSign, onDecline, busy }: { company: string; offer: OfferView; onSign: () => void; onDecline: () => void; busy: boolean }) {
  if (!offer.ok) {
    return (
      <Panel title="Do not sign this offer" testid="offer-bad">
        <p className="err" data-testid="refused">It does not open with your key: {offer.reason}.</p>
        <p><Btn kind="quiet" onClick={onDecline} disabled={busy}>Decline</Btn></p>
      </Panel>
    );
  }
  return (
    <section className="offer" data-testid="offer">
      <p className="lead">{company} offers you</p>
      <p className="big2" data-testid="salary">{money(offer.v!)}</p>
      <p className="soft">{unit()} a month, from {monthName(offer.start)}</p>
      <hr />
      <p className="soft">Only you, {company} and its auditor can see this amount. If a payment is even one unit short, the contract refuses it.</p>
      <div className="stack">
        <Btn onClick={onSign} disabled={busy} testid="sign-offer">Sign this salary</Btn>
        <Btn kind="link" onClick={onDecline} disabled={busy} testid="decline-offer">Decline</Btn>
      </div>
    </section>
  );
}

export function MyPay({ who, keys, vault, company, period, agreementId, salary, others }: { who: Who; keys: KeyPair; vault: string; company: string; period?: number; agreementId?: number; salary?: { v: bigint; rA: bigint }; others: { name: string; address: string }[] }) {
  const job = useJob();
  const [pay, setPay] = useState<Pay | null>(null);
  const [hide, setHide] = useState(false);
  const [mode, setMode] = useState<null | "send" | "withdraw" | "prove">(null);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    const load = () => getRpc().then((rpc) => readPay(rpc, who.address, keys)).then((p) => live && setPay(p), () => undefined);
    void load();
    const t = setInterval(load, 8000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [who.address, keys, tick]);
  const want = parseMoney(amount) ?? 0n;
  const bal = pay?.balance ?? 0n;
  return (
    <>
      <section className="panel" data-testid="my-pay">
        <div className="panel-body">
          <div className="bal">
            {pay === null ? <Wait text="Reading your private balance…" /> : hide ? <span className="big2"><span className="tint big-cover" role="img" aria-label="Hidden balance" /></span> : (
              <span className="big2" data-testid="balance">{pay.balance === null ? "Unknown" : `${money(pay.balance)} ${unit()}`}</span>
            )}
            {pay && <Btn kind="link" onClick={() => setHide(!hide)}>{hide ? "Show" : "Hide"}</Btn>}
          </div>
          <p className="soft">Private balance. Other people see only a covered amount.</p>
          {pay?.balance === null && <p className="err">Your balance on chain does not match the payments Stellar RPC still keeps (about 7 days).</p>}
          <div className="row" style={{ marginTop: 20 }}>
            <Btn onClick={() => setMode("send")} disabled={!bal || !!job.busy} testid="send-open">Send privately</Btn>
            <Btn kind="quiet" onClick={() => setMode("withdraw")} disabled={!bal || !!job.busy} testid="withdraw-open">Withdraw</Btn>
            <Btn kind="quiet" onClick={() => setMode("prove")} disabled={!salary || !period || !!job.busy} testid="prove-salary">Prove my salary</Btn>
          </div>
          {mode === "send" && (
            <form className="sub" onSubmit={(e) => { e.preventDefault(); void job.run("Making the private send…", async (step) => {
              const r = await sendPrivately(await getRpc(), workerProvers.transfer, { token: C().token, auditors: C().auditors, account: who.address, signer: who.signer, keys, to: to.trim(), amount: want, onStep: (s) => step(s === "merging" ? "Moving received money into your balance…" : s === "proving" ? "Making the proof in your browser…" : "Sending…") });
              if (r.mergeTx) logActivity(`${who.label} merged received money`, who.label, r.mergeTx);
              logActivity(`${who.label} sent privately`, who.label, r.sendTx);
              setMode(null);
              setAmount("");
              setTick((n) => n + 1);
            }); }} data-testid="send-form">
              <p className="soft"><b>The amount is hidden. The two addresses and the time are public.</b></p>
              <label className="lbl" htmlFor="send-to">To (a registered Stellar address)</label>
              <input id="send-to" className="inp" value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} data-testid="send-to" />
              {others.length > 0 && <p className="small">{others.map((o) => <Btn key={o.address} kind="link" onClick={() => setTo(o.address)}>{o.name}</Btn>)}</p>}
              <label className="lbl" htmlFor="send-amt">Amount, {unit()}</label>
              <input id="send-amt" className="inp num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="send-amount" />
              <div className="row"><Btn type="submit" disabled={!to || want <= 0n || want > bal || !!job.busy} testid="send-confirm">Send {want > 0n ? money(want) : ""}</Btn><Btn kind="link" onClick={() => setMode(null)}>Cancel</Btn></div>
            </form>
          )}
          {mode === "withdraw" && (
            <form className="sub" onSubmit={(e) => { e.preventDefault(); void job.run("Withdrawing…", async (step) => {
              const r = await withdrawToSelf(await getRpc(), workerProvers.withdraw!, { token: C().token, auditors: C().auditors, account: who.address, signer: who.signer, keys, amount: want, onStep: (s) => step(s === "merging" ? "Moving received money into your balance…" : s === "proving" ? "Making the proof in your browser…" : "Sending…") });
              if (r.mergeTx) logActivity(`${who.label} merged received money`, who.label, r.mergeTx);
              logActivity(`${who.label} withdrew`, who.label, r.withdrawTx);
              setMode(null);
              setAmount("");
              setTick((n) => n + 1);
            }); }} data-testid="withdraw-form">
              <p className="soft"><b>The amount you withdraw becomes public on Stellar.</b> Withdrawing your full salary reveals it.</p>
              <label className="lbl" htmlFor="wd-amt">Amount, {unit()} (up to {money(bal)})</label>
              <input id="wd-amt" className="inp num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="withdraw-amount" />
              {dep().underlying_asset ? null : <p className="soft small">The test dollar is the token {C().underlying.slice(0, 4)}…{C().underlying.slice(-4)}. To see it in a wallet, add that token contract to the wallet's asset list.</p>}
              <div className="row"><Btn type="submit" disabled={want <= 0n || want > bal || !!job.busy} testid="withdraw-confirm">Withdraw {want > 0n ? money(want) : ""}</Btn><Btn kind="link" onClick={() => setMode(null)}>Cancel</Btn></div>
            </form>
          )}
          {mode === "prove" && salary && period && agreementId && (
            <div className="sub" data-testid="proof-warning">
              <p className="warn-t"><b>Anyone who gets this file can read your salary for this agreement, in every month it covers. You can't take it back.</b></p>
              <p className="soft">It holds no key. Whoever you give it to can check it on the Check page, and can forward it.</p>
              <div className="row">
                <Btn onClick={() => { download(`payday-salary-proof-${period}.json`, makeSalaryProof({ network: dep().network.passphrase, factory: C().factory, vault, period, agreement_id: agreementId, worker: who.address, v: salary.v, rA: salary.rA })); setMode(null); }} testid="proof-download">Download the proof</Btn>
                <Btn kind="link" onClick={() => setMode(null)}>Cancel</Btn>
              </div>
            </div>
          )}
          {job.busy && <Wait text={job.busy} />}
          {job.problem && <ProblemBox p={job.problem} />}
        </div>
      </section>
      <h2 className="h3">Payments</h2>
      {pay && pay.rows.length === 0 ? <p className="soft">No payments yet.</p> : (
        <div className="table-wrap" role="region" aria-label="Payments" tabIndex={0}>
          <table className="t plain">
            <thead><tr><th scope="col">From</th><th scope="col">Amount</th><th scope="col">Transaction</th></tr></thead>
            <tbody>
              {(pay?.rows ?? []).map((r) => (
                <tr key={r.hash}>
                  <th scope="row">{r.from === vault ? company : <Addr id={r.from} />}</th>
                  <td>{money(r.amount)}</td>
                  <td><Tx hash={r.hash} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** Temporary accounts: "Viewing as Worker n". */
export function WorkerView({ index }: { index: number }) {
  const book = useBook()!;
  const actors = useActors();
  const job = useJob();
  const who = actors.worker(index)!;
  const [keys, setKeys] = useState<KeyPair | null>(null);
  const [offers, setOffers] = useState<OfferView[] | null>(null);
  useTitle(`Worker ${index + 1}: my pay`);
  useEffect(() => {
    void actors.workerKeys(index).then((k) => setKeys(k?.keys ?? null));
  }, [actors, index]);
  useEffect(() => {
    if (!keys) return;
    let live = true;
    const load = () => getRpc().then((rpc) => workerOffers(rpc, book.company!.vault, who.address, keys)).then((o) => live && setOffers(o), () => undefined);
    void load();
    const t = setInterval(load, 6000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [keys, book.company, who.address]);
  const pending = offers?.find((o) => o.status === 0);
  const active = offers?.find((o) => o.status === 1);
  const others = book.workers.map((w, i) => ({ name: `Worker ${i + 1}`, address: w.address })).filter((_, i) => i !== index);
  return (
    <div className="wrap">
      <PayrollHead title="My pay" sub={`Worker ${index + 1} · ${book.company!.name}`} />
      {!offers || !keys ? <Wait text="Reading your offers from Stellar testnet…" /> : pending ? (
        <OfferCard
          company={book.company!.name}
          offer={pending}
          busy={!!job.busy}
          onSign={() => job.run("Signing…", async () => { await signOffer(await getRpc(), who, book.company!.vault, keys, pending.id); setOffers(await workerOffers(await getRpc(), book.company!.vault, who.address, keys)); })}
          onDecline={() => job.run("Declining…", async () => { await declineOfferAs(await getRpc(), who, book.company!.vault, pending.id); })}
        />
      ) : !active ? (
        <div className="empty">
          <h2>No offer yet</h2>
          <p className="soft">The employer sends salary offers from the Team step.</p>
          <Btn kind="quiet" onClick={() => setView("employer")}>View as Employer</Btn>
        </div>
      ) : (
        <MyPay who={who} keys={keys} vault={book.company!.vault} company={book.company!.name} period={book.period} agreementId={active.id} salary={active.v !== undefined && active.rA !== undefined ? { v: active.v, rA: active.rA } : undefined} others={others} />
      )}
      {job.busy && <Wait text={job.busy} />}
      {job.problem && <ProblemBox p={job.problem} />}
    </div>
  );
}
