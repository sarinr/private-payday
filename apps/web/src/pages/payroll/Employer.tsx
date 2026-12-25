// The employer's four steps: Team, Money, Payday, Paid. The step comes from
// the chain, so a reload continues where the payroll is.
import { useEffect, useState } from "react";
import { getRpc } from "../../lib/rpc.ts";
import { getBook, updateBook, useBook, type Member } from "../../lib/book.ts";
import { useActors } from "../../lib/actors.tsx";
import { useChain, type ChainState } from "../../lib/chain-state.ts";
import { useJob } from "../../lib/job.ts";
import { setView } from "../../lib/view.ts";
import { PERIOD_NOW, dep, createCompany, goOffline, joinTempWorkers, lockFromStellar, openRun, payOrdinary, payTeam, planBlocked, prepareAndSign, sendOffers, unit, uploadAndCheck } from "../../lib/engine.ts";
import { Addr, Btn, Panel, PayrollHead, Steps, Tx, Wait, dayMonth, mmss, money, monthName, parseMoney, useCountdown } from "../../components/kit.tsx";
import { Go, ProblemBox, useTitle } from "../../components/ui.tsx";
import { Activity } from "../../components/Activity.tsx";
import { FundingSource, type Source } from "../../components/Funding.tsx";
import { AgentPanel } from "./Agent.tsx";


/** Which step the payroll is at, from chain. */
export function stepOf(b: ReturnType<typeof getBook>, c: ChainState | null): number {
  if (!b?.company || !c) return 0;
  const offered = b.team.filter((m) => m.agreementId);
  const signed = offered.filter((m) => c.agreements[m.agreementId!]?.status === 1);
  if (!offered.length || signed.length < offered.length || offered.length < b.team.filter((m) => m.worker).length) return 0;
  if (!c.run || c.run.status === 0 || c.run.status === 1) return 1;
  if (c.run.status === 2) return 2;
  return 3;
}

function Approvals({ n, what }: { n: number; what: string }) {
  const a = useActors();
  if (!a.wallet || n === 0) return null;
  return <p className="soft small" data-testid="approvals">{n === 1 ? "1 approval" : `${n} approvals`} in your wallet: {what}.</p>;
}

// ---- Team ----------------------------------------------------------------

/** The invite link holds only the vault and a random invite id, in the fragment (never sent to a server). */
export const inviteLink = (vault: string, invite: string) => `${location.origin}/join#v=${vault}&i=${invite}`;

function Team({ chain }: { chain: ChainState | null }) {
  const book = useBook()!;
  const actors = useActors();
  const job = useJob();
  const [salaries, setSalaries] = useState<Record<number, string>>({});
  const [copied, setCopied] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [name, setName] = useState(book.mode === "temp" ? "Acme Studio" : "");
  const emp = actors.employer();

  // Temporary workers that have not joined yet (a failed or interrupted setup, or a reload): continue.
  const pendingJoins = book.mode === "temp" && book.company && book.workers.some((w) => !w.joined);
  useEffect(() => {
    if (pendingJoins && !job.busy && !job.problem) void job.run("Workers join…", async (step) => joinTempWorkers(await getRpc(), step));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingJoins]);

  if (!book.company) {
    return (
      <Panel
        title="Name your company"
        foot="The name is public. Salaries are not."
        action={<Btn onClick={() => job.run("Creating the company…", async (step) => {
          const rpc = await getRpc();
          await createCompany(rpc, emp!, name.trim() || "Acme Studio", await actors.companyKeys());
          if (getBook()!.mode === "temp") await joinTempWorkers(rpc, step);
        })} disabled={!!job.busy || !emp || !name.trim()} testid="create-company">Create company</Btn>}
      >
        <label className="lbl" htmlFor="co-name">Company name</label>
        <input id="co-name" className="inp" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} data-testid="company-name" />
        <Approvals n={1} what="create the company" />
        {job.busy && <Wait text={job.busy} />}
        {job.problem && <ProblemBox p={job.problem} />}
      </Panel>
    );
  }

  const status = (m: Member) => {
    const a = m.agreementId ? chain?.agreements[m.agreementId] : undefined;
    if (a?.status === 1) return <span className="ok-t">Signed</span>;
    if (a?.status === 2) return <span className="bad-t">Declined</span>;
    if (a?.status === 0) return <span className="wait-t">Offered, waiting for a signature</span>;
    if (m.worker) return <span>Joined, <Addr id={m.worker} /></span>;
    const asked = m.invite ? chain?.joins[m.invite] ?? [] : [];
    if (asked.length) {
      // Anyone with the link can join: show who did, and confirm before an offer.
      return (
        <span className="joins" data-testid="join-confirm">
          {asked.map((a) => (
            <span key={a}>
              Joined: <Addr id={a} />{" "}
              <Btn kind="link" onClick={() => updateBook((b) => { const t = b.team.find((x) => x.invite === m.invite); if (t) t.worker = a; })} testid="confirm-join">Confirm this address</Btn>
            </span>
          ))}
        </span>
      );
    }
    return (
      <span>
        <span className="wait-t">Invited</span>{" "}
        {m.invite && <Btn kind="link" onClick={() => void navigator.clipboard.writeText(inviteLink(book.company!.vault, m.invite!)).then(() => setCopied(m.invite!))} testid="copy-invite">{copied === m.invite ? "Copied" : "Copy invite"}</Btn>}
      </span>
    );
  };
  const ready = book.team.map((m, i) => ({ m, i })).filter(({ m }) => m.worker && !m.agreementId);
  const parsed = ready.map(({ m, i }) => ({ index: i, worker: m.worker!, v: parseMoney(salaries[i] ?? "") }));
  const valid = parsed.length > 0 && parsed.every((p) => p.v !== null && p.v > 0n);
  const offeredUnsigned = book.team.map((m, i) => ({ m, i })).filter(({ m }) => m.agreementId && chain?.agreements[m.agreementId]?.status === 0);
  const temp = book.mode === "temp";

  return (
    <Panel
      title="Agree salaries"
      testid="team"
      foot="Only you, the worker and your auditor see each salary."
      action={ready.length > 0 ? (
        <Btn onClick={() => job.run("Sealing the salaries to each worker…", async () => {
          const vault = getBook()!.company!.vault;
          await sendOffers(await getRpc(), emp!, parsed.map((p) => ({ ...p, v: p.v! })), getBook()!.period ?? PERIOD_NOW, actors.blindFor ? (w) => actors.blindFor!(vault, w) : undefined);
        })} disabled={!valid || !!job.busy || !emp} testid="send-offers">Send {ready.length} {ready.length === 1 ? "offer" : "offers"}</Btn>
      ) : undefined}
    >
      <div className="table-wrap" role="region" aria-label="Team" tabIndex={0}>
        <table className="t">
          <thead><tr><th scope="col">Worker</th><th scope="col">Salary, {unit()}</th><th scope="col">Agreement</th></tr></thead>
          <tbody>
            {book.team.map((m, i) => (
              <tr key={i}>
                <th scope="row">{m.name}</th>
                <td>
                  {m.agreementId ? (m.v ? money(BigInt(m.v)) : "Hidden") : m.worker ? (
                    <input className="inp num" inputMode="decimal" aria-label={`Salary for ${m.name}`} placeholder="0.00" value={salaries[i] ?? ""} onChange={(e) => setSalaries({ ...salaries, [i]: e.target.value })} data-testid={`salary-${i}`} />
                  ) : "—"}
                </td>
                <td>{status(m)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {book.mode === "wallet" && (
        <form className="row invite" onSubmit={(e) => { e.preventDefault(); if (!newName.trim()) return; const id = Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) => x.toString(16).padStart(2, "0")).join(""); updateBook((b) => { b.team.push({ name: newName.trim().slice(0, 40), invite: id }); }); setNewName(""); }}>
          <label className="vh" htmlFor="invite-name">Name (kept in this browser only)</label>
          <input id="invite-name" className="inp" placeholder="Name, kept in this browser only" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={40} data-testid="invite-name" />
          <Btn kind="link" type="submit" testid="invite-add">Invite a worker</Btn>
        </form>
      )}
      <Approvals n={ready.length ? 1 : 0} what="send every offer at once" />
      {temp && offeredUnsigned.length > 0 && (
        <p className="soft" data-testid="switch-hint">
          Each worker signs their own salary.{" "}
          {offeredUnsigned.map(({ i }) => (
            <Btn key={i} kind="link" onClick={() => setView(`worker:${i}`)} testid={`view-worker-${i}`}>View as Worker {i + 1}</Btn>
          ))}
        </p>
      )}
      {job.busy && <Wait text={job.busy} />}
      {job.problem && <ProblemBox p={job.problem} />}
    </Panel>
  );
}

// ---- Money ---------------------------------------------------------------

/** Testnet demo payday: a few minutes from now, or the end of the month. */
function defaultPayBy(temp: boolean): number {
  const now = Math.floor(Date.now() / 1000);
  if (temp) return now + 4 * 60;
  const d = new Date();
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 17) / 1000);
}

/** A wallet employer in a new browser re-types salaries; each must open the commitment on chain exactly. */
function RecoverSalaries({ chain, missing }: { chain: ChainState; missing: { m: Member; i: number }[] }) {
  const actors = useActors();
  const book = useBook()!;
  const [vals, setVals] = useState<Record<number, string>>({});
  const [bad, setBad] = useState<number[]>([]);
  async function save() {
    const { commit, pointFrom, hex, toBytes32 } = await import("@payday/core");
    const wrong: number[] = [];
    const found: Record<number, { v: string; rA: string }> = {};
    for (const { m, i } of missing) {
      const v = parseMoney(vals[i] ?? "");
      const a = chain.agreements[m.agreementId!];
      const rA = await actors.blindFor!(book.company!.vault, m.worker!);
      if (v === null || !a || !commit(v, rA).equals(pointFrom(a.c_agreed))) wrong.push(i);
      else found[i] = { v: v.toString(), rA: hex(toBytes32(rA)) };
    }
    setBad(wrong);
    if (!wrong.length) updateBook((b) => { for (const [i, f] of Object.entries(found)) Object.assign(b.team[Number(i)]!, f); });
  }
  return (
    <Panel title="Enter the salaries again" testid="recover-salaries" foot="This browser does not keep salaries. Each one you type is checked exactly against the signed salary on chain." action={<Btn onClick={save} testid="recover-save">Check and continue</Btn>}>
      {missing.map(({ m, i }) => (
        <p key={i}>
          <label className="lbl" htmlFor={`rec-${i}`}>{m.name}</label>
          <input id={`rec-${i}`} className="inp num" inputMode="decimal" value={vals[i] ?? ""} onChange={(e) => setVals({ ...vals, [i]: e.target.value })} aria-invalid={bad.includes(i)} />
          {bad.includes(i) && <span className="err"> Not the signed salary.</span>}
        </p>
      ))}
    </Panel>
  );
}

function Money({ chain }: { chain: ChainState }) {
  const missing = useBook()!.team.map((m, i) => ({ m, i })).filter(({ m }) => m.agreementId && chain.agreements[m.agreementId]?.status === 1 && !m.v);
  const actors = useActors();
  if (missing.length && actors.blindFor) return <RecoverSalaries chain={chain} missing={missing} />;
  return <MoneyLock chain={chain} />;
}

function MoneyLock({ chain }: { chain: ChainState }) {
  const book = useBook()!;
  const actors = useActors();
  const job = useJob();
  const temp = book.mode === "temp";
  const [source, setSource] = useState<Source>({ kind: "stellar" });
  const [when, setWhen] = useState<"soon" | "month">(temp ? "soon" : "month");
  const signed = book.team.filter((m) => m.agreementId && chain.agreements[m.agreementId]?.status === 1);
  const total = signed.reduce((a, m) => a + BigInt(m.v ?? "0"), 0n);
  const emp = actors.employer();
  const period = book.period ?? PERIOD_NOW;
  async function lock() {
    await job.run("Opening the month…", async (step) => {
      const rpc = await getRpc();
      const payBy = when === "soon" ? Math.floor(Date.now() / 1000) + 4 * 60 : defaultPayBy(false);
      await openRun(rpc, emp!, period, payBy);
      // Test dollars come from the demo faucet; Circle testnet USDC must already be in the wallet.
      if (source.kind === "stellar") await lockFromStellar(rpc, emp!, period, !dep().underlying_asset, step);
    });
  }
  return (
    <Panel
      title="Lock the money"
      testid="money"
      foot="Locked money is set aside for this payroll."
      action={source.kind === "stellar" ? <Btn onClick={lock} disabled={!!job.busy || !emp} testid="lock">Lock {money(total)} {unit()}</Btn> : undefined}
    >
      <div className="two">
        <div>
          <p className="big2" data-testid="total">{money(total)}</p>
          <p className="soft">{unit()} for {signed.length} {signed.length === 1 ? "worker" : "workers"}. This total is public.</p>
          {!temp && (
            <fieldset className="radios">
              <legend>Payday</legend>
              <label><input type="radio" checked={when === "month"} onChange={() => setWhen("month")} /> {dayMonth(defaultPayBy(false))}</label>
              <label><input type="radio" checked={when === "soon"} onChange={() => setWhen("soon")} /> In about 4 minutes (testnet demo)</label>
            </fieldset>
          )}
        </div>
        <FundingSource total={total} value={source} onChange={setSource} temp={temp} period={period} payBy={() => (when === "soon" ? Math.floor(Date.now() / 1000) + 4 * 60 : defaultPayBy(false))} />
      </div>
      {source.kind === "stellar" && (dep().underlying_asset ? <Approvals n={2} what="open the month, lock the money (the USDC must be in your wallet)" /> : <Approvals n={3} what="open the month, get test dollars, lock the money" />)}
      {job.busy && <Wait text={job.busy} />}
      {job.problem && <ProblemBox p={job.problem} />}
    </Panel>
  );
}

// ---- Payday --------------------------------------------------------------

function Payday({ chain, onAgent }: { chain: ChainState; onAgent: () => void }) {
  const missing = useBook()!.team.map((m, i) => ({ m, i })).filter(({ m }) => m.agreementId && chain.agreements[m.agreementId]?.status === 1 && !m.v);
  const actors0 = useActors();
  if (missing.length && actors0.blindFor && !chain.plan) return <RecoverSalaries chain={chain} missing={missing} />;
  return <PaydayInner chain={chain} onAgent={onAgent} />;
}

function PaydayInner({ chain, onAgent }: { chain: ChainState; onAgent: () => void }) {
  const book = useBook()!;
  const actors = useActors();
  const job = useJob();
  const [confirm, setConfirm] = useState(false);
  const plan = chain.plan;
  const payBy = Number(chain.run!.pay_by);
  const left = useCountdown(payBy);
  const emp = actors.employer();
  const keys = actors.employerKeys();
  const n = chain.items.length;

  // Resume: a signed plan whose uploads or checks did not finish.
  useEffect(() => {
    if (plan && plan.armed_at === 0n && book.plan && !job.busy && !job.problem) {
      void job.run("Continuing: uploading and checking the payments…", async (step) => uploadAndCheck(await getRpc(), await actors.fee(await getRpc()), step));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.armed_at, !!plan]);

  const blocked = !plan ? planBlocked(chain.run!, chain.items) : null;
  if (blocked) {
    const left = chain.items.filter((i) => i.status === 0).length;
    return (
      <Panel
        title="Pay this month the ordinary way"
        testid="pay-ordinary"
        foot={`${blocked} A prepared payday must cover every worker, so this month is paid now, one payment at a time.`}
        action={<Btn onClick={() => job.run("Paying…", async (step) => payOrdinary(await getRpc(), emp!, keys!, book.period!, step))} disabled={!!job.busy || !emp || !keys || left === 0} testid="pay-now">Pay {left} now</Btn>}
      >
        <p className="soft">You make and sign each payment. Each one is still checked against the signed salary.</p>
        <Approvals n={left} what="one per payment" />
        {job.busy && <Wait text={job.busy} />}
        {job.problem && <ProblemBox p={job.problem} />}
      </Panel>
    );
  }

  if (!plan || plan.armed_at === 0n) {
    return (
      <Panel
        title="Set payday"
        testid="payday"
        foot={confirm ? <b className="warn-t">After this, you can't change or cancel this month's payments.</b> : `Payday is ${dayMonth(payBy)}. The page prepares all ${n} payments now.`}
        action={
          confirm ? (
            <Btn onClick={() => job.run("Preparing the payments in your browser…", async (step) => {
              const rpc = await getRpc();
              if (!getBook()!.plan || !(await import("@payday/core").then(async (m) => new m.VaultClient(rpc, book.company!.vault).plan()))) await prepareAndSign(rpc, emp!, keys!, book.period!, step);
              await uploadAndCheck(rpc, await actors.fee(rpc), step);
            })} disabled={!!job.busy || !emp || !keys} testid="prepare-confirm">Prepare payday</Btn>
          ) : (
            <Btn onClick={() => setConfirm(true)} disabled={!!job.busy || !emp || !keys} testid="prepare">Prepare payday</Btn>
          )
        }
      >
        <p className="soft">Every payment is made and checked now, against the chain. On payday anyone can submit them, in order. Nobody, including you, can change who is paid or how much.</p>
        <Approvals n={1} what="sign the plan once; uploading and checking use the page's fee account" />
        {plan && plan.armed_at === 0n && <p className="soft">Checked {plan.checked} of {plan.ids.length}.</p>}
        {job.busy && <Wait text={job.busy} />}
        {job.problem && <ProblemBox p={job.problem} />}
      </Panel>
    );
  }

  const open = left === 0;
  return (
    <Panel
      title="Payday is set"
      testid="payday-set"
      foot={open ? "Payday is open. Anyone can press it." : `Opens on ${dayMonth(payBy)}${book.mode === "temp" ? ` (in ${mmss(left ?? 0)})` : ""}. Anyone can press it.`}
      action={<Btn onClick={() => job.run("Paying the team…", async (step) => {
        const rpc = await getRpc();
        // Paying needs nobody's permission: the page's fee account submits it.
        await payTeam(rpc, await actors.fee(rpc), step);
      })} disabled={!open || !!job.busy} testid="pay-team">Pay the team</Btn>}
    >
      <p className="big2" data-testid="payday-date">{dayMonth(payBy)}</p>
      <p className="soft">All {plan.ids.length} payments are ready and can't be changed. You can go offline.</p>
      {plan.paid > 0 && <p className="soft">Paid {plan.paid} of {plan.ids.length}; pressing again continues from the next one.</p>}
      <p><Btn kind="link" onClick={onAgent} testid="agent-link">Let an AI agent run it</Btn></p>
      {book.mode === "temp" && !book.offline && (
        <p><Btn kind="link" onClick={goOffline} testid="go-offline">Go offline: forget the employer and vault keys in this page</Btn></p>
      )}
      {book.offline && <p className="soft" data-testid="offline">The employer and vault keys are gone from this page. Payday still works.</p>}
      {job.busy && <Wait text={job.busy} />}
      {job.problem && <ProblemBox p={job.problem} />}
    </Panel>
  );
}

// ---- Paid ----------------------------------------------------------------

function Paid({ chain }: { chain: ChainState }) {
  const book = useBook()!;
  const [copied, setCopied] = useState(false);
  const link = `${location.origin}/verify/${book.company!.vault}/${book.period}`;
  return (
    <Panel
      title="Everyone is paid"
      testid="paid"
      foot="Anyone with the link can check this payroll. Salaries stay covered."
      action={<Btn onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true))} testid="copy-check">{copied ? "Copied" : "Copy check link"}</Btn>}
    >
      <div className="table-wrap" role="region" aria-label="Payments" tabIndex={0}>
        <table className="t">
          <thead><tr><th scope="col">Worker</th><th scope="col">Salary, {unit()}</th><th scope="col">Status</th><th scope="col">Payment</th></tr></thead>
          <tbody>
            {chain.items.map((it) => {
              const m = book.team.find((x) => x.agreementId === it.agreement_id);
              const tx = book.activity.find((a) => a.what.startsWith("Payments") && a.what.includes("paid"))?.hash;
              return (
                <tr key={it.agreement_id}>
                  <th scope="row">{m?.name ?? <Addr id={it.worker} />}</th>
                  <td>{m?.v ? money(BigInt(m.v)) : "Hidden"}</td>
                  <td className={it.status === 1 ? "ok-t" : "wait-t"}>{it.status === 1 ? "Paid" : "Not yet"}</td>
                  <td>{tx ? <Tx hash={tx} /> : <Go to={`/verify/${book.company!.vault}/${book.period}`}>Check</Go>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

export function EmployerView() {
  const book = useBook()!;
  const { chain, error } = useChain();
  const [activity, setActivity] = useState(false);
  const [agent, setAgent] = useState(false);
  const step = stepOf(book, chain);
  useTitle(book.company ? `${book.company.name}: payroll` : "Start a payroll");
  useEffect(() => {
    if (book.company && !book.period) updateBook((b) => (b.period = PERIOD_NOW));
  }, [book.company, book.period]);
  // Step 0 (Team) works without chain data, so it stays mounted while the first read arrives.
  const loading = book.company && !chain && step > 0;
  return (
    <div className="wrap">
      <PayrollHead
        title={monthName(book.period ?? PERIOD_NOW)}
        sub={book.company ? <>{book.company.name} · <Addr id={book.company.vault} /></> : "New payroll"}
        right={book.company && <button type="button" className="hbtn" onClick={() => setActivity(!activity)} aria-expanded={activity} data-testid="activity-toggle">{activity ? "Hide activity" : "Activity"}</button>}
      />
      <Steps at={step} />
      {error && <p className="err" role="alert">Stellar testnet is busy or did not answer ({error.slice(0, 80)}). Retrying…</p>}
      <div className={activity ? "with-aside" : ""}>
        <div>
          {loading ? <Wait text="Reading the payroll from Stellar testnet…" /> : agent ? (
            <AgentPanel vault={book.company!.vault} period={book.period!} onBack={() => setAgent(false)} />
          ) : step === 0 ? <Team chain={chain} /> : step === 1 ? <Money chain={chain!} /> : step === 2 ? <Payday chain={chain!} onAgent={() => setAgent(true)} /> : <Paid chain={chain!} />}
        </div>
        {activity && <Activity />}
      </div>
    </div>
  );
}
