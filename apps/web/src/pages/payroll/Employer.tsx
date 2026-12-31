// The employer's steps: Team, Money, Payday, Paid. The step comes from the chain, so a reload
// continues where the payroll is.
import { useEffect, useState, type ReactNode } from "react";
import { VaultClient } from "@payday/core";
import { getRpc } from "../../lib/rpc.ts";
import { getBook, updateBook, useBook, type Member } from "../../lib/book.ts";
import { useActors } from "../../lib/actors.tsx";
import { useActivity } from "../../lib/activity.ts";
import { useChain, type ChainState } from "../../lib/chain-state.ts";
import { useJob, type Job } from "../../lib/job.ts";
import { onePersonChange, openedMonths, totalReveals } from "../../lib/months.ts";
import { syncRecords } from "../../lib/records.ts";
import { defaultPayday } from "../../lib/payday.ts";
import { canOfferAgain, offerAgain, paidOf, stepOf } from "../../lib/steps.ts";
import { dropPlan, missingUploads } from "../../lib/plan-store.ts";
import { setView } from "../../lib/view.ts";
import { C, PERIOD_NOW, checkVault, dep, createCompany, discardPlan, goOffline, joinTempWorkers, lockFromStellar, openRun, payOrdinary, payTeam, paydayAfterSigning, planBlocked, prepareAndSign, recoverSalaries, resumeCompany, sendOffers, unit, uploadAndCheck } from "../../lib/engine.ts";
import { Addr, Btn, Loading, Panel, PayrollHead, Skel, SkelLines, SkelPanel, Steps, Tx, dateTime, dayMonth, mmss, money, monthName, parseMoney, short, useCopy, useCountdown } from "../../components/kit.tsx";
import { Cover, Go, useTitle } from "../../components/ui.tsx";
import { ActivityDrawer } from "../../components/Activity.tsx";
import { FundingSource, useEvmFunding, type Source } from "../../components/Funding.tsx";
import { AgentPanel } from "./Agent.tsx";
import { EmployerBackup } from "../../components/EmployerBackup.tsx";

function Approvals({ n, what }: { n: number; what: string }) {
  const a = useActors();
  if (!a.wallet || n === 0) return null;
  return <p className="soft small" data-testid="approvals">{n === 1 ? "1 approval" : `${n} approvals`} in your wallet: {what}.</p>;
}

/** The main button, or "Unlock my payroll" while the wallet's keys are not in memory. */
function MainAction({ children }: { children: ReactNode }) {
  const a = useActors();
  if (a.locked && a.unlock) return <Btn onClick={a.unlock} loading={!!a.unlockJob?.busy} wallet testid="unlock">Unlock my payroll</Btn>;
  return <>{children}</>;
}

/** A panel's job, or the unlock job while it runs or failed (its error shows in the same panel). */
function useStepJob(job: Job): Job {
  const a = useActors();
  return a.locked && a.unlockJob && (a.unlockJob.busy || a.unlockJob.problem) ? a.unlockJob : job;
}

// ---- Team ----------------------------------------------------------------

/** The invite link holds only the vault and a random invite id, in the fragment (never sent to a server). */
export const inviteLink = (vault: string, invite: string) => `${location.origin}/join#v=${vault}&i=${invite}`;

function Team({ chain }: { chain: ChainState | null }) {
  const book = useBook()!;
  const actors = useActors();
  const job = useJob("team");
  const shown = useStepJob(job);
  const [salaries, setSalaries] = useState<Record<number, string>>({});
  const copy = useCopy();
  const [name, setName] = useState(book.mode === "temp" ? "Acme Studio" : "");
  const emp = actors.employer();

  // A company whose creation or joins were cut short (a failure or a reload): continue.
  const pending = book.mode === "temp" && ((!book.company && !!book.pendingCompany) || (!!book.company && book.workers.some((w) => !w.joined)));
  useEffect(() => {
    if (pending && !job.busy && !job.problem) {
      void job.run("Continuing…", async (step) => {
        const rpc = await getRpc();
        if (!getBook()!.company && !(await resumeCompany(rpc))) {
          step("Creating the company…");
          await createCompany(rpc, emp!, getBook()!.pendingCompany!.name, await actors.companyKeys());
        }
        await joinTempWorkers(rpc, step);
      }, { long: true, key: `setup:${getBook()?.employer.address}` });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  if (!book.company) {
    return (
      <Panel
        key="name"
        title="Name your company"
        job={shown}
        foot="The name is public. Salaries are not."
        action={<MainAction><Btn onClick={() => void job.run("Creating the company…", async (step) => {
          const rpc = await getRpc();
          if (!(await resumeCompany(rpc))) await createCompany(rpc, emp!, name.trim() || "Acme Studio", await actors.companyKeys());
          if (getBook()!.mode === "temp") await joinTempWorkers(rpc, step);
        }, { long: true, key: `setup:${getBook()?.employer.address}` })} loading={!!job.busy} disabled={!emp || !name.trim()} wallet testid="create-company">Create company</Btn></MainAction>}
      >
        <label className="lbl" htmlFor="co-name">Company name</label>
        <input id="co-name" className="inp" value={name} onChange={(e) => { setName(e.target.value); job.clear(); }} maxLength={40} disabled={!!job.busy} data-testid="company-name" />
        <Approvals n={1} what="create the company" />
      </Panel>
    );
  }

  const rename = (i: number, n: string) => updateBook((b) => { b.team[i]!.name = n.trim().slice(0, 40); });
  const status = (m: Member, i: number) => {
    const a = m.agreementId ? chain?.agreements[m.agreementId] : undefined;
    if (a?.status === 1) return <span className="ok-t">Signed</span>;
    if (a?.status === 2) return <span><span className="bad-t">Declined</span>{canOfferAgain(m, chain) && <>{" "}<Btn kind="link" onClick={() => { setSalaries((s) => ({ ...s, [i]: "" })); updateBook((b) => offerAgain(b, i)); }} disabled={!!job.busy} testid="offer-again">Offer again</Btn></>}</span>;
    if (a?.status === 0) return <span className="wait-t">Offered, waiting for a signature</span>;
    if (m.worker) return <span>Joined, <Addr id={m.worker} /></span>;
    if (book.mode === "temp") return <span className="wait-t">Joining…</span>;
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
        {m.invite && <Btn kind="link" onClick={() => copy.copy(inviteLink(book.company!.vault, m.invite!))} testid="copy-invite">{copy.label(inviteLink(book.company!.vault, m.invite), "Copy invite")}</Btn>}{" "}
        {m.invite && copy.failed(inviteLink(book.company!.vault, m.invite)) && <code className="link-box" data-testid="invite-link">{inviteLink(book.company!.vault, m.invite)}</code>}
        {m.invite && <Btn kind="link" onClick={() => updateBook((b) => { b.team = b.team.filter((x) => x.invite !== m.invite); })} testid="remove-invite">Remove</Btn>}
      </span>
    );
  };
  const ready = book.team.map((m, i) => ({ m, i })).filter(({ m }) => m.worker && !m.agreementId);
  const parsed = ready.map(({ m, i }) => ({ index: i, worker: m.worker!, v: parseMoney(salaries[i] ?? "") }));
  const valid = parsed.length > 0 && parsed.every((p) => p.v !== null && p.v > 0n);
  const offeredUnsigned = book.team.map((m, i) => ({ m, i })).filter(({ m }) => m.agreementId && chain?.agreements[m.agreementId]?.status === 0);
  const temp = book.mode === "temp";
  const start = chain ? chain.nextPeriod || PERIOD_NOW : null;
  // A later month: the employer confirms the team before the money step.
  const later = book.mode === "wallet" && !!chain?.opened && !chain.run;
  const canContinue = later && book.team.some((m) => m.agreementId && chain?.agreements[m.agreementId]?.status === 1) && !job.busy;
  const note = temp && offeredUnsigned.length > 0 ? (
    <span data-testid="switch-hint">
      Each worker signs their own salary.{" "}
      <span className="links">
        {offeredUnsigned.map(({ i }) => (
          <Btn key={i} kind="link" onClick={() => setView(`worker:${i}`)} testid={`view-worker-${i}`}>View as Worker {i + 1}</Btn>
        ))}
      </span>
    </span>
  ) : "Only you, the worker and your auditor see each salary.";

  const empty = book.team.length === 0;
  return (
    <Panel
      key="team"
      title={empty ? "Invite your first worker" : "Agree salaries"}
      testid="team"
      job={shown}
      foot={empty ? "Invite a worker. They join from the link. Then you send the offer." : note}
      action={ready.length > 0 || job.busy ? (
        <MainAction>
          <Btn onClick={() => void job.run("Sealing the salaries to each worker…", async () => {
            await sendOffers(await getRpc(), emp!, parsed.map((p) => ({ ...p, v: p.v! })), actors.blinds);
          }, { key: `offers:${book.company!.vault}` })} loading={!!job.busy} disabled={!valid || !emp} wallet testid="send-offers">{ready.length === 1 ? "Send 1 offer" : `Send ${ready.length} offers`}</Btn>
        </MainAction>
      ) : canContinue ? (
        <Btn onClick={() => updateBook((b) => (b.teamReady = b.period))} testid="team-continue">{`Continue to ${monthName(book.period ?? PERIOD_NOW)}`}</Btn>
      ) : undefined}
    >
      {!empty && (
        <div className="table-wrap" role="region" aria-label="Team" tabIndex={0}>
          <table className="t team-t">
            <thead><tr><th scope="col">Worker</th><th scope="col">Salary, {unit()}</th><th scope="col">Agreement</th></tr></thead>
            <tbody>
              {book.team.map((m, i) => (
                <tr key={i}>
                  <th scope="row"><WorkerName m={m} onName={book.mode === "wallet" ? (n) => rename(i, n) : undefined} /></th>
                  <td className="sal-cell">
                    {m.agreementId ? (m.v ? money(BigInt(m.v)) : <Cover label="Hidden salary" />) : m.worker ? (
                      <input className="inp num" inputMode="decimal" aria-label={`Salary for ${m.name || short(m.worker)}`} placeholder="0.00" value={salaries[i] ?? ""} onChange={(e) => { setSalaries({ ...salaries, [i]: e.target.value }); job.clear(); }} disabled={!!job.busy} data-testid={`salary-${i}`} />
                    ) : "—"}
                  </td>
                  <td>{status(m, i)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {ready.length > 0 && start && <p className="soft small" data-testid="offer-start">{`Starts in ${monthName(start)}`}</p>}
      <Approvals n={ready.length ? 1 : 0} what="send every offer at once" />
      {book.mode === "wallet" && <AddWorker main={empty} />}
    </Panel>
  );
}

/** A worker's name, or their short address with "Add a name" when the page found them on chain. */
export function WorkerName({ m, onName }: { m: Member; onName?: (n: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState("");
  if (m.name) return <>{m.name}</>;
  if (editing && onName) {
    return (
      <form className="name-edit" onSubmit={(e) => { e.preventDefault(); if (v.trim()) onName(v); setEditing(false); }}>
        <label className="vh" htmlFor={`name-${m.worker}`}>Name for {m.worker}</label>
        <input id={`name-${m.worker}`} className="inp" value={v} onChange={(e) => setV(e.target.value)} maxLength={40} autoFocus data-testid="worker-name-input" />
        <Btn kind="link" type="submit" testid="worker-name-save">Save</Btn>
      </form>
    );
  }
  return (
    <span className="name-none">
      {m.worker ? <Addr id={m.worker} /> : "—"}
      {onName && <> <Btn kind="link" onClick={() => setEditing(true)} testid="worker-name-add">Add a name</Btn></>}
    </span>
  );
}

/** Wallet employers: a new invite link for one worker, with a name kept in this browser. */
function AddWorker({ main }: { main?: boolean }) {
  const book = useBook()!;
  const [name, setName] = useState("");
  const [made, setMade] = useState<{ name: string; link: string } | null>(null);
  const copy = useCopy();
  const create = () => {
    const n = name.trim().slice(0, 40);
    if (!n) return;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) => x.toString(16).padStart(2, "0")).join("");
    updateBook((b) => { b.team.push({ name: n, invite: id }); });
    setMade({ name: n, link: inviteLink(book.company!.vault, id) });
    setName("");
  };
  return (
    <section className={`add-worker${main ? " add-main" : ""}`} aria-labelledby="add-worker-h" data-testid="add-worker">
      <h3 id="add-worker-h" className="sub-h">Add a worker</h3>
      <form className="add-row" onSubmit={(e) => { e.preventDefault(); create(); }}>
        <div className="field">
          <label className="lbl" htmlFor="invite-name">Worker name</label>
          <input id="invite-name" className="inp" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} aria-describedby="invite-name-hint" data-testid="invite-name" />
          <span id="invite-name-hint" className="soft small">Kept in this browser only</span>
        </div>
        <Btn kind="quiet" type="submit" disabled={!name.trim()} testid="invite-add">Create invite link</Btn>
      </form>
      {made && (
        <div className="invite-made" data-testid="invite-made">
          <p className="small">Invite link for {made.name}. Send it to them; it holds no name or salary.</p>
          <div className="copy-row">
            <code className="link-box" data-testid="invite-made-link">{made.link}</code>
            <Btn kind="quiet" onClick={() => copy.copy(made.link)} testid="copy-new-invite">{copy.label(made.link, "Copy")}</Btn>
          </div>
          <span className="vh" role="status">{copy.label(made.link, "")}</span>
        </div>
      )}
    </section>
  );
}

// ---- Money ---------------------------------------------------------------

/** A wallet employer in a new browser re-types salaries; each must open the commitment on chain exactly. */
function RecoverSalaries({ missing }: { missing: { m: Member; i: number }[] }) {
  const actors = useActors();
  const book = useBook()!;
  const [vals, setVals] = useState<Record<number, string>>({});
  const [bad, setBad] = useState<number[]>([]);
  const job = useJob("recover");
  const save = () => job.run("Checking the salaries on Stellar…", async () => {
    const found = await recoverSalaries(await getRpc(), book.company!.vault, actors.blinds!, missing.map(({ m, i }) => ({ id: m.agreementId!, v: parseMoney(vals[i] ?? "") })));
    const wrong = missing.filter((_, k) => !found[k]).map(({ i }) => i);
    setBad(wrong);
    if (!wrong.length) updateBook((b) => { missing.forEach(({ i }, k) => Object.assign(b.team[i]!, found[k])); });
  });
  return (
    <Panel title="Enter the salaries again" testid="recover-salaries" job={job} foot="This browser has no copy of these salaries. Each one you type is checked exactly against the signed salary on chain." action={<Btn onClick={() => void save()} loading={!!job.busy} testid="recover-save">Check and continue</Btn>}>
      {missing.map(({ m, i }) => (
        <p key={i}>
          <label className="lbl" htmlFor={`rec-${i}`}>{m.name || short(m.worker ?? "")}</label>
          <input id={`rec-${i}`} className="inp num" inputMode="decimal" value={vals[i] ?? ""} onChange={(e) => setVals({ ...vals, [i]: e.target.value })} aria-invalid={bad.includes(i)} aria-describedby={`rec-${i}-err`} />
          <span id={`rec-${i}-err`} className="err">{bad.includes(i) ? " Not the signed salary." : ""}</span>
        </p>
      ))}
    </Panel>
  );
}

/** Signed salaries this browser does not know (a wallet employer in a new browser, or before Unlock). */
function useMissing(chain: ChainState) {
  return useBook()!.team.map((m, i) => ({ m, i })).filter(({ m }) => m.agreementId && chain.agreements[m.agreementId]?.status === 1 && !m.v);
}

function Money({ chain }: { chain: ChainState }) {
  const missing = useMissing(chain);
  const actors = useActors();
  if (missing.length && actors.blinds && !actors.locked) return <RecoverSalaries missing={missing} />;
  return <MoneyLock chain={chain} />;
}

function MoneyLock({ chain }: { chain: ChainState }) {
  const book = useBook()!;
  const actors = useActors();
  const job = useJob("money");
  const temp = book.mode === "temp";
  const [source, setSource] = useState<Source>({ kind: "stellar" });
  const [when, setWhen] = useState<"soon" | "month">("month");
  const signed = book.team.filter((m) => m.agreementId && chain.agreements[m.agreementId]?.status === 1);
  const known = signed.every((m) => m.v);
  const total = signed.reduce((a, m) => a + BigInt(m.v ?? "0"), 0n);
  const emp = actors.employer();
  const period = book.period ?? PERIOD_NOW;
  // Temporary accounts: payday right after the plan is signed. Wallets: about 4 minutes (people approve each step), or the default date.
  const payBy = () => (temp ? paydayAfterSigning(signed.length) : when === "soon" ? Math.floor(Date.now() / 1000) + 4 * 60 : defaultPayday(period, Math.floor(Date.now() / 1000)));
  const evm = useEvmFunding({ total, value: source, period, payBy, job });
  const shown = useStepJob(job);
  // After locking, the button stays busy until the chain moves this payroll to the next step.
  const [locked, setLocked] = useState(false);
  const fromEvm = source.kind === "evm" || evm.started;
  const [change, setChange] = useState<"joined" | "left" | null>(null);
  const vault = book.company!.vault;
  const live = Object.values(chain.agreements).map((a) => `${a.id}:${a.status}:${a.last_period}`).join();
  useEffect(() => {
    let on = true;
    void getRpc().then((rpc) => onePersonChange(new VaultClient(rpc, vault), period, Object.values(chain.agreements))).then((c) => on && setChange(c), () => undefined);
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault, period, live]);
  const reveals = totalReveals(signed.length, change);
  async function lock() {
    await job.run("Opening the month…", async (step) => {
      const rpc = await getRpc();
      await checkVault(rpc, actors.employerKeys()!);
      await openRun(rpc, emp!, period, payBy());
      // Test dollars come from the demo faucet; Circle testnet USDC must already be in the wallet.
      if (source.kind === "stellar") await lockFromStellar(rpc, emp!, period, !dep().underlying_asset, step);
      if (temp) updateBook((b) => (b.autoPrepare = period));
      setLocked(true);
    }, { long: true, key: `lock:${book.company!.vault}:${period}` });
  }
  return (
    <Panel
      title="Lock the money"
      testid="money"
      job={shown}
      foot={temp ? <b className="warn-t">Locking also prepares payday at once. After that, nobody can change or cancel this month's payments.</b> : "Next, prepare payday: workers are protected once payday is set."}
      action={
        <MainAction>
          {!fromEvm ? (
            <Btn onClick={lock} loading={!!job.busy || locked} disabled={!emp || !known} wallet testid="lock">{known ? `Lock ${money(total)} ${unit()}` : `Lock ${unit()}`}</Btn>
          ) : evm.started && !job.busy ? (
            <Btn onClick={() => void evm.cont()} testid="continue-transfer">Continue the transfer</Btn>
          ) : (
            <Btn onClick={() => void evm.pay()} loading={!!job.busy} disabled={!evm.q || !known} wallet testid="pay-evm">{evm.chain ? `Lock ${money(total)} from ${evm.chain.name}` : "Lock"}</Btn>
          )}
        </MainAction>
      }
    >
      <div className="two">
        <div>
          <p className="big2" data-testid="total">{known ? money(total) : <Cover label="Total hidden until you unlock" />}</p>
          <p className="soft">{unit()} for {signed.length} {signed.length === 1 ? "worker" : "workers"}. This total is public.</p>
          {reveals && <p className="soft small" data-testid="total-reveals">{reveals}</p>}
          {temp ? (
            <p className="soft" data-testid="payday-when">{((m) => `Payday: in about ${m} ${m === 1 ? "minute" : "minutes"}.`)(Math.max(1, Math.round((paydayAfterSigning(signed.length) - Date.now() / 1000) / 60)))}</p>
          ) : (
            <fieldset className="radios">
              <legend>Payday</legend>
              <label><input type="radio" checked={when === "month"} onChange={() => setWhen("month")} /> {dayMonth(defaultPayday(period, Math.floor(Date.now() / 1000)))}</label>
              <label><input type="radio" checked={when === "soon"} onChange={() => setWhen("soon")} /> In about 4 minutes (testnet demo)</label>
            </fieldset>
          )}
        </div>
        <FundingSource value={source} onChange={(s) => { job.clear(); setSource(s); }} temp={temp} evm={evm} busy={!!job.busy} />
      </div>
      {!fromEvm && (dep().underlying_asset ? <Approvals n={2} what="open the month, lock the money (the USDC must be in your wallet)" /> : <Approvals n={3} what="open the month, get test dollars, lock the money" />)}
    </Panel>
  );
}

// ---- Payday --------------------------------------------------------------

function Payday({ chain, onAgent }: { chain: ChainState; onAgent: () => void }) {
  const missing = useMissing(chain);
  const actors = useActors();
  if (missing.length && actors.blinds && !actors.locked && !chain.plan) return <RecoverSalaries missing={missing} />;
  return <PaydayInner chain={chain} onAgent={onAgent} />;
}

/** Whether this browser can finish the signed plan: it has every payment that is not uploaded yet. */
function usePlanData(vault: string, plan: ChainState["plan"]): "here" | "missing" | null {
  const [s, setS] = useState<{ of: string; is: "here" | "missing" } | null>(null);
  const of = plan && plan.armed_at === 0n ? `${plan.signed_at}:${plan.uploaded}` : null;
  useEffect(() => {
    if (!plan || !of) return;
    let live = true;
    void missingUploads(vault, plan).then((u) => live && setS({ of, is: u ? "here" : "missing" }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault, of]);
  return s && s.of === of ? s.is : null;
}

function PaydayInner({ chain, onAgent }: { chain: ChainState; onAgent: () => void }) {
  const book = useBook()!;
  const actors = useActors();
  const job = useJob("payday");
  const payJob = useJob("pay");
  const shown = useStepJob(job);
  const [confirm, setConfirm] = useState(false);
  const plan = chain.plan;
  const payBy = Number(chain.run!.pay_by);
  const left = useCountdown(payBy);
  const emp = actors.employer();
  const keys = actors.employerKeys();
  const n = chain.items.length;
  const armed = !!plan && plan.armed_at > 0n;
  const blocked = !plan ? planBlocked(chain.run!, chain.items) : null;
  const finish = usePlanData(book.company!.vault, plan);
  // A plan must be signed before payday; after it, the month is paid the ordinary way.
  const late = !plan && !job.busy && (left ?? 1) === 0;

  const prepare = () =>
    job.run("Preparing the payments in your browser…", async (step) => {
      const rpc = await getRpc();
      const { VaultClient } = await import("@payday/core");
      if (!(await new VaultClient(rpc, book.company!.vault).plan())) await prepareAndSign(rpc, emp!, keys!, book.period!, step);
      await uploadAndCheck(rpc, await actors.fee(rpc), step);
    }, { long: true, key: `prepare:${book.company!.vault}` });

  // Discards a plan nobody can finish; before payday, and with every salary known, a new one is prepared at once.
  // The plan that was just discarded, until the next read of the chain.
  const [gone, setGone] = useState<bigint | null>(null);
  const known = chain.items.every((it) => book.team.some((m) => m.agreementId === it.agreement_id && m.v));
  const renew = !!plan && finish === "missing" && known && (left ?? 1) > 0;
  const again = () =>
    job.run("Discarding the unfinished payday…", async (step) => {
      const rpc = await getRpc();
      await discardPlan(rpc, emp!);
      setGone(plan!.signed_at);
      if (!renew) return;
      await prepareAndSign(rpc, emp!, keys!, book.period!, step);
      await uploadAndCheck(rpc, await actors.fee(rpc), step);
    }, { long: true, key: `prepare:${book.company!.vault}` });

  // Continue: a plan to prepare right after locking (temporary accounts), or a signed plan whose uploads or checks did not finish.
  useEffect(() => {
    if (job.busy || job.problem || blocked) return;
    if (!plan && book.autoPrepare === book.period && emp && keys && !late) void prepare();
    else if (plan && plan.armed_at === 0n && finish === "here") void job.run("Continuing: uploading and checking the payments…", async (step) => uploadAndCheck(await getRpc(), await actors.fee(await getRpc()), step), { long: true, key: `prepare:${book.company!.vault}` });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.armed_at, !!plan, finish]);

  if (blocked || late) {
    const unpaid = chain.items.filter((i) => i.status === 0).length;
    return (
      <Panel
        title="Pay this month the ordinary way"
        testid="pay-ordinary"
        job={shown}
        foot={blocked ? `${blocked} A prepared payday must cover every worker, so this month is paid now, one payment at a time.` : "Payday came before a plan was signed, so this month is paid now, one payment at a time."}
        action={<MainAction><Btn onClick={() => void job.run("Paying…", async (step) => payOrdinary(await getRpc(), emp!, keys!, book.period!, step), { long: true, key: `pay:${book.company!.vault}` })} loading={!!job.busy} disabled={!emp || !keys || unpaid === 0} wallet testid="pay-now">{`Pay ${unpaid} now`}</Btn></MainAction>}
      >
        <p className="soft">You make and sign each payment. Each one is still checked against the signed salary.</p>
        <Approvals n={unpaid} what="one per payment" />
      </Panel>
    );
  }

  if (plan && !armed && finish === "missing" && !job.busy && plan.signed_at !== gone) {
    const over = left === 0;
    return (
      <Panel
        title="Payday is not set"
        testid="plan-lost"
        job={shown}
        foot={over ? "Payday has passed. After this, you pay the month the ordinary way, one payment at a time." : "Nothing was paid, and the money stays in the vault."}
        action={<MainAction><Btn onClick={() => void again()} disabled={!emp || !keys} wallet testid="prepare-again">{over ? "Discard the unfinished payday" : "Prepare payday again"}</Btn></MainAction>}
      >
        <p className="soft">You signed this payday, but its payments were not all sent, and this browser doesn't have them. If you signed in another browser, open this page there to finish it.</p>
        <Approvals n={renew ? 2 : 1} what={renew ? "discard the unfinished payday, sign the new one" : "discard the unfinished payday"} />
      </Panel>
    );
  }

  if (!armed) {
    // A plan being prepared right after locking, or one that is signed and being checked: the page is on it.
    const working = !!plan || !!job.busy || (book.autoPrepare === book.period && !!emp && !!keys);
    return (
      <Panel
        title={working ? "Setting payday" : "Set payday"}
        testid="payday"
        job={shown}
        foot={confirm ? <b className="warn-t">After this, you can't change or cancel this month's payments.</b> : working ? "The page prepares and checks every payment against the chain." : `Payday is ${dayMonth(payBy)}. The page prepares all ${n} payments now.`}
        action={
          <MainAction>
            {confirm || working ? (
              <Btn onClick={() => void prepare()} loading={!!job.busy || (working && !job.problem)} disabled={!emp || !keys} wallet testid="prepare-confirm">Prepare payday</Btn>
            ) : (
              <Btn onClick={() => setConfirm(true)} disabled={!emp || !keys} testid="prepare">Prepare payday</Btn>
            )}
          </MainAction>
        }
      >
        <p className="soft">Every payment is made and checked now, against the chain. On payday anyone can submit them, in order. Nobody, including you, can change who is paid or how much.</p>
        <Approvals n={1} what="sign the plan once; uploading and checking use the page's fee account" />
      </Panel>
    );
  }

  const open = left === 0;
  return (
    <Panel
      title="Payday is set"
      testid="payday-set"
      job={payJob}
      foot={open ? "Payday is open. Pay the team now." : "You can go offline. The payments can't be changed."}
      action={<Btn onClick={() => void payJob.run("Paying the team…", async (step) => {
        const rpc = await getRpc();
        // Paying needs nobody's permission: the page's fee account submits it.
        await payTeam(rpc, await actors.fee(rpc), step);
      }, { long: true, key: `pay:${book.company!.vault}` })} loading={!!payJob.busy} disabled={!open} testid="pay-team">Pay the team</Btn>}
    >
      <PaydayWhen at={payBy} left={left ?? 0} />
      <p className="soft">{plan!.ids.length === 1 ? "The payment is ready and can't be changed." : plan!.ids.length === 2 ? "Both payments are ready and can't be changed." : `All ${plan!.ids.length} payments are ready and can't be changed.`}</p>
      <p className="soft small">{plan!.paid > 0 ? `Paid ${plan!.paid} of ${plan!.ids.length}; pressing again continues from the next one.` : "\u00a0"}</p>
      <div className="row">
        <Btn kind="link" onClick={onAgent} testid="agent-link">Let an AI agent run it</Btn>
        {book.mode === "temp" && !book.offline && <Btn kind="link" onClick={goOffline} testid="go-offline">Go offline: forget the employer and vault keys in this page</Btn>}
        {book.offline && <span className="soft" data-testid="offline">The employer and vault keys are gone from this page. Payday still works.</span>}
      </div>
    </Panel>
  );
}

/**
 * Under a day away: a live countdown as the main value. A day or more: the date, "in 12 days".
 * The ticking digits are hidden from screen readers; they hear the time once, and "open" when it is.
 */
export function PaydayWhen({ at, left }: { at: number; left: number }) {
  const days = Math.round(left / 86400);
  return (
    <div className="when" data-testid="payday-when">
      {left === 0 ? (
        <p className="big2" data-testid="payday-open">Payday is open</p>
      ) : left < 86400 ? (
        <p className="big2"><span aria-hidden="true">Opens in <span className="num-fixed" data-testid="countdown">{mmss(left)}</span></span><span className="vh">Payday opens at {dateTime(at)}</span></p>
      ) : (
        <p className="big2" data-testid="payday-date">{new Date(at * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</p>
      )}
      <p className="soft" data-testid="payday-at">{left >= 86400 ? `${dateTime(at)}, in ${days} ${days === 1 ? "day" : "days"}` : dateTime(at)}</p>
      <span className="vh" role="status">{left === 0 ? "Payday is open." : ""}</span>
    </div>
  );
}

// ---- Paid ----------------------------------------------------------------

function Paid({ chain }: { chain: ChainState }) {
  const book = useBook()!;
  const copy = useCopy();
  const rows = useActivity(book.company?.vault);
  const link = `${location.origin}/verify/${book.company!.vault}/${book.period}`;
  const tx = rows.find((a) => a.what.startsWith("Payments") && a.what.includes("paid"))?.hash;
  const next = chain.nextPeriod;
  const isLast = !!next && next > (book.period ?? 0);
  // Going offline forgot the employer and vault keys: this page can't run another month.
  const canNext = isLast && !(book.mode === "temp" && book.offline);
  const month = monthName(book.period ?? 0);
  const all = chain.run?.status !== 4;
  return (
    <Panel
      title={all ? "Everyone is paid" : "Not everyone was paid"}
      testid="paid"
      foot={book.mode === "temp" && book.offline && isLast ? "This page forgot the employer keys when you went offline, so it can't run another month here." : !all ? `${paidOf(chain.run!, month)} The month is closed.` : "Anyone with the link can check this payroll. Salaries stay covered."}
      action={
        <div className="row">
          <Btn kind={canNext ? "quiet" : "main"} onClick={() => copy.copy(link)} testid="copy-check">{copy.label(link, "Copy check link")}</Btn>
          {canNext && <Btn onClick={() => updateBook((b) => {
            // New invites go through the Team step first; otherwise the team carries on.
            if (b.team.every((m) => m.agreementId)) b.teamReady = next;
            b.period = next; b.plan = undefined; b.autoPrepare = undefined; b.payBy = undefined; b.funding = undefined;
          })} testid="next-month">{`Start ${monthName(next)}`}</Btn>}
        </div>
      }
    >
      <div className="table-wrap" role="region" aria-label="Payments" tabIndex={0}>
        <table className="t fixed-t paid-t">
          <thead><tr><th scope="col">Worker</th><th scope="col">Salary, {unit()}</th><th scope="col">Status</th><th scope="col">Payment</th></tr></thead>
          <tbody>
            {chain.items.map((it) => {
              const m = book.team.find((x) => x.agreementId === it.agreement_id);
              return (
                <tr key={it.agreement_id}>
                  <th scope="row">{m?.name || <Addr id={it.worker} />}</th>
                  <td>{m?.v ? money(BigInt(m.v)) : <Cover label="Hidden salary" />}</td>
                  <td className={it.status === 1 ? "ok-t" : "wait-t"}>{it.status === 1 ? "Paid" : all ? "Not yet" : "Not paid"}</td>
                  <td>{tx && book.period === (book.months ?? []).at(-1) ? <Tx hash={tx} /> : <Go to={`/verify/${book.company!.vault}/${book.period}`}>Check</Go>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {book.mode === "wallet" && canNext && <AddWorker />}
    </Panel>
  );
}

/** The payroll's months: open an earlier one, or come back to the latest. */
export function MonthMenu({ months, current, onPick }: { months: number[]; current: number; onPick: (p: number) => void }) {
  const [open, setOpen] = useState(false);
  if (months.length < 2) return <h1>{monthName(current)}</h1>;
  return (
    <div className="menu month-menu">
      <h1>
        <button type="button" className="month-btn" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="month-menu">
          {monthName(current)} <span aria-hidden="true">▾</span>
        </button>
      </h1>
      {open && (
        <ul className="menu-list" role="menu">
          {months.map((m) => (
            <li key={m} role="none">
              <button type="button" role="menuitemradio" aria-checked={m === current} onClick={() => { onPick(m); setOpen(false); }} data-testid={`month-${m}`}>{monthName(m)}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The skeleton of the step being loaded: the same layout and size as its panel. */
function StepSkeleton({ step }: { step: number }) {
  if (step === 1) {
    return (
      <Loading>
        <section className="panel">
          <div className="panel-body">
            <h2 className="panel-title"><Skel w="40%" h="0.9em" /></h2>
            <div className="two">
              <div>
                <p className="big2"><Skel w={300} h="0.9em" /></p>
                <p className="soft"><Skel w="70%" /></p>
                <p className="soft"><Skel w="85%" /></p>
              </div>
              <div>
                <span className="lbl"><Skel w={80} /></span>
                <Skel w="100%" h={52} />
                <p className="soft small"><Skel w="90%" /></p>
              </div>
            </div>
          </div>
          <div className="panel-foot"><div className="panel-note"><Skel w="75%" /></div><Skel w={200} h={52} /></div>
        </section>
      </Loading>
    );
  }
  if (step === 2) {
    return (
      <Loading>
        <section className="panel">
          <div className="panel-body">
            <h2 className="panel-title"><Skel w="35%" h="0.9em" /></h2>
            <SkelLines n={2} last="40%" />
          </div>
          <div className="panel-foot"><div className="panel-note"><Skel w="60%" /></div><Skel w={190} h={52} /></div>
        </section>
      </Loading>
    );
  }
  return <SkelPanel rows={3} table />;
}

/** Placed once per page load, so a month the person opened stays open. */
let placed: string | null = null;

export function useEmployerSync(chain: ChainState | null) {
  const book = useBook()!;
  const { walletKeys } = useActors();
  const closed = chain?.run && chain.run.status >= 3 && Number(chain.run.period) === book.period ? book.period : undefined;
  useEffect(() => {
    if (book.mode === "temp" && closed && book.demo?.month !== closed) updateBook((b) => (b.demo = { done: true, month: closed }));
  }, [book.mode, book.demo?.month, closed]);
  // Set, by this browser or another: the prepared payments are on chain, and this copy is not needed.
  const setMonth = chain?.plan && chain.plan.armed_at > 0n ? Number(chain.plan.period) : closed;
  useEffect(() => {
    if (setMonth && book.company) dropPlan(book.company.vault, setMonth);
  }, [setMonth, book.company]);
  // The payments' events are copied while RPC still has them.
  const settled = chain?.run?.settled ?? 0;
  const paidVault = book.company?.vault;
  useEffect(() => {
    if (!walletKeys || !settled || !paidVault) return;
    void getRpc().then((rpc) => syncRecords(rpc, paidVault, C().token, walletKeys)).catch(() => undefined);
  }, [walletKeys, settled, paidVault]);
  useEffect(() => {
    if (book.company && !book.period) updateBook((b) => (b.period = PERIOD_NOW));
  }, [book.company, book.period]);
  // The month comes from the contract: the month after the last opened run, or the earliest active start for the first.
  useEffect(() => {
    // Never away from a month this page opened: a read can see the new next month before it sees that run.
    if (chain && !chain.run && chain.nextPeriod && book.period !== chain.nextPeriod && !(book.months ?? []).includes(book.period ?? 0)) updateBook((b) => (b.period = chain.nextPeriod));
  }, [chain, book.period, book.months]);
  // The team is the contract's live agreements plus this browser's names and invites:
  // a worker missing here would still be in the month's payroll.
  useEffect(() => {
    if (!chain || !book.company) return;
    const known = new Set(book.team.map((m) => m.agreementId).filter(Boolean));
    const add = Object.entries(chain.agreements).filter(([id, a]) => (a.status === 0 || a.status === 1) && !known.has(Number(id)));
    if (!add.length) return;
    updateBook((b) => {
      for (const [id, a] of add) {
        const m = b.team.find((x) => x.worker === a.worker && !x.agreementId);
        if (m) m.agreementId = Number(id);
        else b.team.push({ name: "", worker: a.worker, agreementId: Number(id) });
      }
    });
  }, [chain, book.company, book.team]);
  // A wallet employer back in a new tab: every opened month goes in the menu; the page opens
  // an unfinished one, otherwise the next.
  const vault = book.company?.vault;
  useEffect(() => {
    if (!vault || book.mode !== "wallet" || placed === vault) return;
    placed = vault;
    void (async () => {
      const vc = new VaultClient(await getRpc(), vault);
      const next = Number(await vc.nextPeriod());
      if (!next) return;
      const runs = await openedMonths(vc);
      const months = runs.map((r) => Number(r.period));
      const lastRun = runs.at(-1);
      const last = months.at(-1);
      const unfinished = !!lastRun && (lastRun.status === 0 || lastRun.status === 2);
      updateBook((b) => {
        b.months = [...new Set([...(b.months ?? []), ...months])].sort();
        b.period = unfinished ? last : next;
      });
    })().catch(() => (placed = null));
  }, [vault, book.mode]);
}

/** `inner`: inside a page that already has the layout and title (a wallet payroll before its company exists). */
export function EmployerView({ inner }: { inner?: boolean } = {}) {
  const book = useBook()!;
  const { chain, error } = useChain();
  const [activity, setActivity] = useState(false);
  const [agent, setAgent] = useState(false);
  const step = stepOf(book, chain);
  const actors = useActors();
  useTitle(book.company ? `${book.company.name}: payroll` : "Start a payroll");
  useEmployerSync(chain);
  // Before the first chain read: the Team step if no offer was sent yet (it needs no chain data), else a skeleton.
  const guess = book.team.some((m) => m.agreementId) ? (book.autoPrepare || book.plan ? 2 : 1) : 0;
  const loading = !!book.company && !chain && guess > 0;
  const head = inner ? null : (
      <PayrollHead
        title={monthName(book.period ?? PERIOD_NOW)}
        titleNode={<MonthMenu months={[...new Set([...(book.months ?? []), ...(chain?.nextPeriod && chain.nextPeriod === book.period ? [book.period] : [])])].sort()} current={book.period ?? PERIOD_NOW} onPick={(m) => updateBook((b) => (b.period = m))} />}
        sub={book.company ? <>{book.company.name} · <Addr id={book.company.vault} /></> : "New payroll"}
        right={<button type="button" className="hbtn" onClick={() => setActivity(!activity)} aria-expanded={activity} disabled={!book.company} data-testid="activity-toggle">Activity</button>}
      />
  );
  return (
    <div className={inner ? undefined : "wrap"}>
      {book.mode === "wallet" && book.company && <p className="back"><Go to="/employer">Back to the dashboard</Go></p>}
      {head}
      <Steps at={chain || !book.company ? step : guess} />
      <div>
        <div>
          {loading ? (
            error ? <Panel title="Stellar testnet did not answer" foot="The page keeps trying."><p className="soft"><Skel w="60%" /></p></Panel> : <StepSkeleton step={guess} />
          ) : agent ? (
            <AgentPanel vault={book.company!.vault} period={book.period!} onBack={() => setAgent(false)} />
          ) : step === 0 ? <Team chain={chain} /> : step === 1 ? <Money chain={chain!} /> : step === 2 ? <Payday chain={chain!} onAgent={() => setAgent(true)} /> : <Paid chain={chain!} />}
          {book.company && (!actors.wallet || actors.walletKeys) && <div className="row between under"><span /><EmployerBackup wallet={actors.walletKeys} /></div>}
        </div>
      </div>
      <ActivityDrawer open={activity} onClose={() => setActivity(false)} />
    </div>
  );
}
