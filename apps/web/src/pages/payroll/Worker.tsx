// A worker sees only their own pay: the offer, then My pay with Send privately, Withdraw and Prove my
// salary. A send or withdrawal whose result is unknown is settled on chain before it can run again.
import { useEffect, useState } from "react";
import { BalanceUnknown, VaultClient, fetchFilteredEvents, makeSalaryProof, readAccountState, scValToNative, withdrawToSelf, sendPrivately, xdr, type AccountState, type Deployment, type HistoryRow, type Rpc, type SavedAccountState } from "@payday/core";
import type { KeyPair } from "stellar-confidential-token-sdk";
import { useBook } from "../../lib/book.ts";
import { useActors } from "../../lib/actors.tsx";
import { getRpc } from "../../lib/rpc.ts";
import { useJob, type Job } from "../../lib/job.ts";
import { showProblem } from "../../lib/problem.ts";
import { setView } from "../../lib/view.ts";
import { logActivity } from "../../lib/activity.ts";
import { clearPending, markPending, settlePending } from "../../lib/pending.ts";
import { workerProvers } from "../../prover/client.ts";
import { download } from "../../lib/session.ts";
import { dep, declineOfferAs, signOffer, unit, workerOffers, type OfferView, type Who } from "../../lib/engine.ts";
import { Addr, Btn, CopyText, Empty, Loading, Modal, Panel, PayrollHead, Skel, SkelLines, Tx, money, monthName, parseMoney } from "../../components/kit.tsx";
import { contractLink } from "../../config.ts";
import { Cover, useTitle } from "../../components/ui.tsx";
import { paidMonths } from "../../lib/months.ts";
import { keepGet, keepPut } from "../../lib/keep.ts";
import { BackupLinks } from "../../components/Backup.tsx";
import { PayActivity } from "../../components/Activity.tsx";
import type { WalletKeys } from "../../lib/keys.ts";

interface PayRow {
  hash: string;
  kind: HistoryRow["kind"];
  /** The sender of a payment received, the recipient of a send. */
  other?: string;
  amount: bigint;
  ledger: number;
  /** YYYYMM: the payroll month for a vault payment, else the month of the transaction. */
  month?: number;
}
interface Kept {
  state: SavedAccountState;
  rows: PayRow[];
}
interface Pay {
  balance: bigint | null;
  rows: PayRow[];
  state?: AccountState;
}

const decode = (b: string) => scValToNative(xdr.ScVal.fromXDR(b, "base64"));
const sym = (s: string) => xdr.ScVal.scvSymbol(s).toXDR("base64");
const monthOf = (t: number) => {
  const d = new Date(t * 1000);
  return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1;
};
const monthCache = new Map<string, number>();
const payLabel = (token: string, address: string) => `pay:${token}:${address}`;

/**
 * The balance and payments, from the state kept in this browser plus only the
 * events since it (Stellar RPC keeps about 7 days), checked against chain.
 * The new state is kept again after every read.
 */
async function readPay(rpc: Rpc, token: string, address: string, keys: KeyPair, vaults: string[], wallet?: WalletKeys | null): Promise<Pay> {
  const kept = await keepGet<Kept>(payLabel(token, address), wallet);
  let r;
  try {
    r = await readAccountState(rpc, token, address, keys, kept?.state);
  } catch (e) {
    if (e instanceof BalanceUnknown) return { balance: null, rows: kept?.rows ?? [] };
    throw e;
  }
  const start = kept && r.source === "saved" ? kept.state.ledger + 1 : undefined;
  const periods = new Map<string, number>();
  const paidBy = vaults.filter((v) => r.rows.some((x) => x.other === v));
  if (paidBy.length) {
    for (const e of await fetchFilteredEvents(rpc, [{ type: "contract", contractIds: paidBy.slice(0, 5), topics: [[sym("item_settled"), "*", "*"]] }], start).catch(() => [])) {
      periods.set(e.txHash, Number(decode(e.topics[1]!)));
    }
  }
  const fresh: PayRow[] = await Promise.all(
    r.rows.map(async (x) => {
      let month = periods.get(x.txHash) ?? monthCache.get(x.txHash);
      if (month === undefined) {
        const tx = await rpc.rawGetTransaction(x.txHash).catch(() => undefined);
        if (tx?.createdAt) monthCache.set(x.txHash, (month = monthOf(Number(tx.createdAt))));
      }
      return { hash: x.txHash, kind: x.kind, other: x.other, amount: x.amount, ledger: x.ledger, month };
    }),
  );
  const seen = new Set(fresh.map((x) => `${x.hash}:${x.kind}`));
  const rows = [...(kept?.rows ?? []).filter((x) => !seen.has(`${x.hash}:${x.kind}`)), ...fresh].sort((x, y) => y.ledger - x.ledger);
  await keepPut(payLabel(token, address), { state: { ...r.state, ledger: r.ledger }, rows } satisfies Kept, wallet);
  return { balance: r.total, rows, state: r.state };
}

/** A company and the signed offer opened with the worker's key. */
export const jobOf = (vault: string, company: string, o?: OfferView | null): PayJob => ({ vault, company, agreementId: o?.id, salary: o?.v !== undefined && o.rA !== undefined ? { v: o.v, rA: o.rA } : undefined });

/** An offer to sign or decline (also the Join flow's second screen). */
export function OfferCard({ company, offer, onSign, onDecline, job, testid = "offer", temp, d = dep() }: { d?: Deployment; company: string; offer: OfferView; onSign: () => void; onDecline?: () => void; job: Job; testid?: string; temp?: boolean }) {
  const [which, setWhich] = useState<"sign" | "decline" | null>(null);
  useEffect(() => {
    if (!job.busy) setWhich(null);
  }, [job.busy]);
  if (!offer.ok) {
    return (
      <Panel title="Do not sign this offer" testid="offer-bad" job={job} foot="Declining tells the employer. Nothing is paid." action={onDecline ? <Btn kind="quiet" onClick={() => { setWhich("decline"); onDecline(); }} loading={which === "decline"} disabled={!!job.busy} wallet={!temp}>Decline</Btn> : undefined}>
        <p className="err" data-testid="refused">It does not open with your key: {offer.reason}.</p>
      </Panel>
    );
  }
  return (
    <Panel
      testid={testid}
      job={job}
      className="offer-panel"
      foot="Only you, the employer and its auditor can see this amount. If a payment is even one unit short, the contract refuses it."
      action={
        <div className="row">
          {onDecline && <Btn kind="link" onClick={() => { setWhich("decline"); onDecline(); }} loading={which === "decline"} disabled={!!job.busy} testid="decline-offer" wallet={!temp}>Decline</Btn>}
          <Btn onClick={() => { setWhich("sign"); onSign(); }} loading={which === "sign"} disabled={!!job.busy} testid="sign-offer" wallet={!temp}>Sign this salary</Btn>
        </div>
      }
    >
      <p className="lead">{company} offers you</p>
      <p className="big2" data-testid="salary">{money(offer.v!)}</p>
      <p className="soft">{unit(d)} a month, from {monthName(offer.start)}</p>
    </Panel>
  );
}

/** The same size as OfferCard, for the first load. */
export function OfferSkeleton() {
  return (
    <Loading>
      <section className="panel offer-panel">
        <div className="panel-body">
          <p className="lead"><Skel w="40%" /></p>
          <p className="big2"><Skel w={260} h="0.9em" /></p>
          <p className="soft"><Skel w="35%" /></p>
        </div>
        <div className="panel-foot">
          <div className="panel-note"><SkelLines n={2} /></div>
          <Skel w={190} h={52} />
        </div>
      </section>
    </Loading>
  );
}

const X = ({ onClick }: { onClick: () => void }) => (
  <button type="button" className="dlg-x" aria-label="Close" onClick={onClick}>
    <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 4l10 10M14 4 4 14" stroke="currentColor" strokeWidth="2.2" /></svg>
  </button>
);

type Mode = null | "send" | "withdraw" | "prove";

/** A company that pays into this balance. The balance belongs to the account and token, not to a company. */
export interface PayJob {
  vault: string;
  company: string;
  agreementId?: number;
  salary?: { v: bigint; rA: bigint };
}

export function MyPay({ who, keys, jobs, others, onUnlock, unlockJob, wallet, backupExtra, d = dep() }: { d?: Deployment; who: Who; keys: KeyPair | null; jobs: PayJob[]; others: { name: string; address: string }[]; onUnlock?: () => void; unlockJob?: Job; wallet?: WalletKeys | null; backupExtra?: Record<string, unknown> }) {
  // One scope per token: a problem shows only under the balance it is about.
  const scope = `mypay:${d.contracts.token}`;
  const job = useJob(scope);
  // What this browser sends is listed under the first company: a send or withdrawal belongs to none.
  const vault = jobs[0]!.vault;
  const vaults = jobs.map((j) => j.vault).join();
  const [done, setDone] = useState<{ what: string; hash: string } | null>(null);
  const [activity, setActivity] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const [pay, setPay] = useState<Pay | null>(null);
  const [hide, setHide] = useState(false);
  const [mode, setMode] = useState<Mode>(null);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [tick, setTick] = useState(0);
  const [proofs, setProofs] = useState<{ job: PayJob; month: number }[]>([]);
  const [pick, setPick] = useState<number | null>(null);
  const token = d.contracts.token;
  useEffect(() => {
    if (!keys) return;
    let live = true;
    const load = () => getRpc().then((rpc) => readPay(rpc, token, who.address, keys, vaults.split(","), wallet)).then((p) => { if (live) { setPay(p); setReadFailed(false); } }, () => live && setReadFailed(true));
    void load();
    const t = setInterval(load, 8000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [token, who.address, keys, vaults, tick, wallet]);
  // The months each agreement was paid in, from the contract: each can be proved.
  const paidCount = pay?.rows.filter((r) => r.kind === "received").length ?? 0;
  const provable = jobs.filter((j) => j.agreementId && j.salary);
  const provableKey = provable.map((j) => `${j.vault}:${j.agreementId}`).join();
  useEffect(() => {
    if (!provableKey || !paidCount) return;
    let live = true;
    void getRpc()
      .then((rpc) => Promise.all(provable.map(async (j) => (await paidMonths(new VaultClient(rpc, j.vault), j.agreementId!)).map((month) => ({ job: j, month })))))
      .then((x) => live && setProofs(x.flat()), () => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provableKey, paidCount]);
  const proof = proofs[pick ?? proofs.length - 1];
  // A withdrawal or send signed before a reload: say whether it went through.
  useEffect(() => {
    let live = true;
    let told = false;
    void getRpc()
      .then((rpc) => settlePending(rpc, token, who.address, (p) => {
        if (told || !live) return;
        told = true;
        showProblem({ scope, p: { message: `Checking on Stellar whether your earlier ${p.kind === "withdraw" ? "withdrawal" : "private send"} went through. This takes up to two minutes; nothing is sent twice.`, details: "", info: true } });
      }))
      .then((o) => {
        if (!live || o.state === "none") return;
        const what = o.p.kind === "withdraw" ? "withdrawal" : "private send";
        if (o.state === "done") {
          logActivity(o.p.vault ?? vault, who.address, o.p.kind === "withdraw" ? "You withdrew" : "You sent privately", who.label, o.p.hash);
          showProblem({ scope, p: { message: `Your ${what} went through.`, details: "", info: true } });
        } else if (o.state === "unknown") showProblem({ scope, p: { message: `We can't tell whether your earlier ${what} went through.`, next: "Check your balance and the payments list before you send again.", details: o.p.hash, info: true } });
        else showProblem({ scope, p: { message: `Your earlier ${what} did not go through. Nothing was sent.`, details: "", info: true } });
        setTick((n) => n + 1);
      }, () => undefined);
    return () => {
      live = false;
    };
  }, [token, scope, who.address, who.label, vault]);

  const want = parseMoney(amount) ?? 0n;
  const bal = pay?.balance ?? 0n;
  const close = () => {
    if (!job.busy) {
      setMode(null);
      job.clear();
    }
  };
  /** Before a withdrawal or send: an earlier one whose result is unknown is settled first. */
  async function settled(kind: "withdraw" | "send", step: (s: string) => void): Promise<boolean> {
    const rpc = await getRpc();
    const o = await settlePending(rpc, token, who.address, () => step("Checking on Stellar whether your earlier attempt went through…"));
    if (o.state === "done") {
      logActivity(o.p.vault ?? vault, who.address, o.p.kind === "withdraw" ? "You withdrew" : "You sent privately", who.label, o.p.hash);
      setMode(null);
      setTick((n) => n + 1);
      showProblem({ scope, p: { message: o.p.kind === kind ? `Your earlier ${kind === "withdraw" ? "withdrawal" : "private send"} went through, so nothing more was sent.` : "Your earlier action went through. Check your balance, then try again.", details: "", info: true } });
      return false;
    }
    if (o.state === "unknown") {
      setMode(null);
      showProblem({ scope, p: { message: "We can't tell whether your earlier attempt went through.", next: "Check your balance and the payments list; if it is not there, try again.", details: o.p.hash, info: true } });
      return false;
    }
    return true;
  }
  const onStep = (step: (s: string) => void) => (s: string) => step(s === "merging" ? "Moving received money into your balance…" : s === "proving" ? "Making the proof in your browser…" : "Sending…");

  if (!keys) {
    return (
      <Panel testid="my-pay" job={unlockJob} foot="Your pay is on Stellar. Your wallet's key message opens the amounts in this page." action={<Btn onClick={onUnlock} loading={!!unlockJob?.busy} wallet testid="unlock">Unlock my pay</Btn>}>
        <div className="bal">
          <span className="bal-slot"><span className="big2"><Cover label="Hidden balance" /></span></span>
        </div>
      </Panel>
    );
  }

  return (
    <>
      <Panel
        testid="my-pay"
        job={mode ? undefined : job}
        foot={pay === null && readFailed ? "Stellar testnet did not answer. The page keeps trying." : pay?.balance === null ? <span className="err" data-testid="balance-unknown">This browser can't open your balance: Stellar RPC no longer keeps the older payments, and no saved state opens it. Load your backup.</span> : done ? <span data-testid="done-note">{done.what} <Tx hash={done.hash} /></span> : "Private balance. Other people see only a covered amount."}
        action={<button type="button" className="hbtn" onClick={() => setActivity(true)} data-testid="activity-toggle">Activity</button>}
      >
        <div className="bal">
          <span className="bal-slot">
            {pay === null ? <Skel w={260} h={56} /> : hide ? <span className="big2"><span className="tint big-cover" role="img" aria-label="Hidden balance" /></span> : (
              <span className="big2" data-testid="balance">{pay.balance === null ? "Unknown" : `${money(pay.balance)} ${unit(d)}`}</span>
            )}
          </span>
          <Btn kind="link" onClick={() => setHide(!hide)} disabled={pay === null}>{hide ? "Show" : "Hide"}</Btn>
        </div>
        {done?.what === "Withdrawn." && !d.underlying_asset && <TokenLine underlying={d.contracts.underlying} />}
        <div className="row" style={{ marginTop: 20 }}>
          <Btn onClick={() => { job.clear(); setDone(null); setMode("send"); }} disabled={!bal || !!job.busy} testid="send-open">Send privately</Btn>
          <Btn kind="quiet" onClick={() => { job.clear(); setDone(null); setMode("withdraw"); }} disabled={!bal || !!job.busy} testid="withdraw-open">Withdraw</Btn>
          <Btn kind="quiet" onClick={() => { job.clear(); setDone(null); setMode("prove"); }} disabled={!proof || !!job.busy} testid="prove-salary">Prove my salary</Btn>
        </div>
      </Panel>

      <Modal open={mode === "send"} onClose={close} label="Send privately" testid="send-dialog">
        <form onSubmit={(e) => { e.preventDefault(); void job.run("Making the private send…", async (step) => {
          if (!(await settled("send", step))) return;
          const r = await sendPrivately(await getRpc(), workerProvers.transfer, { token, auditors: d.contracts.auditors, account: who.address, signer: who.signer, keys, to: to.trim(), amount: want, known: pay?.state, validSecs: validFor(who), onStep: onStep(step), onSigned: (hash, until, x) => markPending(token, who.address, { kind: "send", hash, until, vault, ...x }) });
          clearPending(token, who.address);
          if (r.mergeTx) logActivity(vault, who.address, "You moved received money into your balance", who.label, r.mergeTx);
          logActivity(vault, who.address, "You sent privately", who.label, r.sendTx);
          setDone({ what: "Sent privately.", hash: r.sendTx });
          setMode(null);
          setAmount("");
          setTick((n) => n + 1);
        }, { long: true, key: `spend:${who.address}` }); }} data-testid="send-form">
          <Panel title="Send privately" job={job} foot={<b>The amount is hidden. The two addresses and the time are public.</b>} action={<Btn type="submit" disabled={!to || want <= 0n || want > bal || !!job.busy} loading={!!job.busy} wallet testid="send-confirm">Send</Btn>}>
            <X onClick={close} />
            <div className="field">
              <label className="lbl" htmlFor="send-to">To (a registered Stellar address)</label>
              <input id="send-to" className="inp" value={to} onChange={(e) => { setTo(e.target.value); job.clear(); }} spellCheck={false} data-testid="send-to" />
            </div>
            {others.length > 0 && <p className="small"><span className="links">{others.map((o) => <Btn key={o.address} kind="link" onClick={() => setTo(o.address)}>{o.name}</Btn>)}</span></p>}
            <div className="field">
              <label className="lbl" htmlFor="send-amt">Amount, {unit(d)} (up to {money(bal)})</label>
              <input id="send-amt" className="inp num" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); job.clear(); }} data-testid="send-amount" />
            </div>
          </Panel>
        </form>
      </Modal>

      <Modal open={mode === "withdraw"} onClose={close} label="Withdraw" testid="withdraw-dialog">
        <form onSubmit={(e) => { e.preventDefault(); void job.run("Withdrawing…", async (step) => {
          if (!(await settled("withdraw", step))) return;
          const r = await withdrawToSelf(await getRpc(), workerProvers.withdraw!, { token, auditors: d.contracts.auditors, account: who.address, signer: who.signer, keys, amount: want, known: pay?.state, validSecs: validFor(who), onStep: onStep(step), onSigned: (hash, until, x) => markPending(token, who.address, { kind: "withdraw", hash, until, vault, ...x }) });
          clearPending(token, who.address);
          if (r.mergeTx) logActivity(vault, who.address, "You moved received money into your balance", who.label, r.mergeTx);
          logActivity(vault, who.address, "You withdrew", who.label, r.withdrawTx);
          setDone({ what: "Withdrawn.", hash: r.withdrawTx });
          setMode(null);
          setAmount("");
          setTick((n) => n + 1);
        }, { long: true, key: `spend:${who.address}` }); }} data-testid="withdraw-form">
          <Panel title="Withdraw" job={job} foot={<b>The amount you withdraw becomes public on Stellar. Withdrawing your full salary reveals it.</b>} action={<Btn type="submit" disabled={want <= 0n || want > bal || !!job.busy} loading={!!job.busy} wallet testid="withdraw-confirm">Withdraw</Btn>}>
            <X onClick={close} />
            <div className="field">
              <label className="lbl" htmlFor="wd-amt">Amount, {unit(d)} (up to {money(bal)})</label>
              <input id="wd-amt" className="inp num" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); job.clear(); }} data-testid="withdraw-amount" />
            </div>
            {d.underlying_asset ? null : <TokenLine underlying={d.contracts.underlying} />}
          </Panel>
        </form>
      </Modal>

      <Modal open={mode === "prove"} onClose={close} label="Prove my salary" testid="proof-warning">
        <Panel title="Prove my salary" foot={<b className="warn-t">Anyone who gets this file can read your salary for this agreement, in every month it covers. You can't take it back.</b>} action={proof ? <Btn onClick={() => { download(`payday-salary-proof-${proof.month}.json`, makeSalaryProof({ network: d.network.passphrase, factory: d.contracts.factory, vault: proof.job.vault, period: proof.month, agreement_id: proof.job.agreementId!, worker: who.address, v: proof.job.salary!.v, rA: proof.job.salary!.rA })); setMode(null); }} testid="proof-download">Download the proof</Btn> : undefined}>
          <X onClick={close} />
          <p className="soft">It holds no key. Whoever you give it to can check it on the Check page, and can forward it.</p>
          {proofs.length > 1 && (
            <div className="field">
              <label className="lbl" htmlFor="prove-month">Month</label>
              <select id="prove-month" className="inp" value={pick ?? proofs.length - 1} onChange={(e) => setPick(Number(e.target.value))} data-testid="proof-month">
                {proofs.map((p, i) => <option key={`${p.job.vault}:${p.month}`} value={i}>{jobs.length > 1 ? `${p.job.company}, ` : ""}{monthName(p.month)}</option>)}
              </select>
            </div>
          )}
        </Panel>
      </Modal>

      <div className="row between">
        <h2 className="h3">Payments</h2>
        <BackupLinks label={payLabel(token, who.address)} account={who.address} wallet={wallet} extra={backupExtra} onLoaded={() => setTick((n) => n + 1)} />
      </div>
      <div className="table-wrap" role="region" aria-label="Payments" tabIndex={0}>
        <table className="t plain fixed-t pay-t">
          <thead><tr><th scope="col">Month</th><th scope="col">Type</th><th scope="col">With</th><th scope="col">Amount</th><th scope="col">Transaction</th></tr></thead>
          <tbody>
            {pay === null ? (
              <tr><td><Skel w={100} /></td><td><Skel w={70} /></td><td><Skel w={100} /></td><td><Skel w={80} /></td><td><Skel w={40} /></td></tr>
            ) : pay.rows.length === 0 ? (
              <tr><td colSpan={5} className="soft">No payments yet.</td></tr>
            ) : (
              pay.rows.map((r) => (
                <tr key={`${r.hash}:${r.kind}`} data-testid={`pay-row-${r.kind}`}>
                  <td data-testid="pay-month">{r.month ? monthName(r.month) : "—"}</td>
                  <td>{KIND[r.kind]}</td>
                  <th scope="row">{r.kind === "withdrawn" ? "Your account" : r.kind === "deposited" ? "—" : jobs.find((j) => j.vault === r.other)?.company ?? (r.other ? <Addr id={r.other} /> : "—")}</th>
                  <td>{hide ? <Cover /> : `${r.kind === "sent" || r.kind === "withdrawn" ? "−" : ""}${money(r.amount)}`}</td>
                  <td><Tx hash={r.hash} /></td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <PayActivity open={activity} onClose={() => setActivity(false)} vault={vault} account={who.address} />
    </>
  );
}

/** Withdrawn test dollars are a token a wallet shows only once its contract is added. */
function TokenLine({ underlying }: { underlying: string }) {
  return (
    <div className="token-line" data-testid="token-line">
      <p className="soft small">Withdrawn test dollars go to your Stellar account. To see them in a wallet, add this token contract to its asset list.</p>
      <CopyText value={underlying} label="Token contract address" testid="token-contract" />
      <p className="small"><a href={contractLink(underlying)} target="_blank" rel="noreferrer" data-testid="token-contract-link">The contract on Stellar Lab</a></p>
    </div>
  );
}

const KIND: Record<HistoryRow["kind"], string> = { received: "Received", sent: "Sent privately", withdrawn: "Withdrawn", deposited: "Deposited" };

/** Withdrawals and sends from a wallet may wait for its approval: they stay valid longer. */
const validFor = (who: Who) => ((who.signer as { interactive?: boolean }).interactive ? 300 : 120);

/** Temporary accounts: "Viewing as Worker n". */
export function WorkerView({ index }: { index: number }) {
  const book = useBook()!;
  const actors = useActors();
  const job = useJob("offer");
  const who = actors.worker(index)!;
  const [keys, setKeys] = useState<KeyPair | null>(null);
  const [offers, setOffers] = useState<OfferView[] | null>(null);
  const [tick, setTick] = useState(0);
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
  }, [keys, book.company, who.address, tick]);
  const pending = offers?.find((o) => o.status === 0);
  const active = offers?.find((o) => o.status === 1);
  const others = book.workers.map((w, i) => ({ name: `Worker ${i + 1}`, address: w.address })).filter((_, i) => i !== index);
  return (
    <div className="wrap">
      <PayrollHead title="My pay" sub={`Worker ${index + 1} · ${book.company!.name}`} />
      <div className="pay-area">
      {!offers || !keys ? <OfferSkeleton /> : pending ? (
        <OfferCard
          company={book.company!.name}
          offer={pending}
          job={job}
          onSign={() => void job.run("Signing…", async () => { await signOffer(await getRpc(), who, book.company!.vault, keys, pending.id); setTick((n) => n + 1); })}
          onDecline={() => void job.run("Declining…", async () => { await declineOfferAs(await getRpc(), who, book.company!.vault, pending.id); setTick((n) => n + 1); })}
        />
      ) : !active && offers.some((o) => o.status === 2) ? (
        <><Empty title={`You declined the offer from ${book.company!.name}`} text="The employer sees that you declined. Nothing was paid. If they send a new offer, it appears here." action={<Btn kind="quiet" onClick={() => setView("employer")}>View as Employer</Btn>} /><div data-testid="declined-offer" /></>
      ) : !active ? (
        <Empty title="No offer yet" text="The employer sends salary offers from the Team step." action={<Btn kind="quiet" onClick={() => setView("employer")}>View as Employer</Btn>} />
      ) : (
        <MyPay who={who} keys={keys} jobs={[jobOf(book.company!.vault, book.company!.name, active)]} others={others} />
      )}
      </div>
    </div>
  );
}
