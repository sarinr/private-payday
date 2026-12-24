import { useEffect, useMemo, useState } from "react";
import { VaultClient, decryptForAuditor, fetchRunEvents, formatAmount, monthName, parseBackup, smallTeamWarning } from "@payday/core";
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { DEPLOYMENT, accountLink, contractLink, txLink } from "../config.ts";
import { makeSalaryProof } from "@payday/core";
import { getRpc } from "../lib/rpc.ts";
import { download, getWallets, setWallets, updateWallets, useWallets, type Wallets } from "../lib/session.ts";
import { PERIOD_NOW, acceptOffer, createCompany, createGuestWallets, declineOffer, finishGuestSetup, fundRun, offerSalary, openRun, payEveryone, withdrawPay, type PayStatus } from "../lib/actions.ts";
import { clearProblem, refreshEmployer, refreshWorker, resetGuest, start, useGuest, vaultBusy, type Role } from "../lib/guest-store.ts";
import { explain, type Problem } from "../lib/errors.ts";
import { proverInfo } from "../prover/client.ts";
import { Cover, Go, Out, ProblemBox, StatusLine, useTitle } from "../components/ui.tsx";

const C = DEPLOYMENT.contracts;
const ASSET = { symbol: "PTD", decimals: 7 };
const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;
/** "3250" or "3250.5" test dollars → smallest unit (7 decimals), rounded to a multiple of 10. */
const units = (s: string) => {
  const [w = "0", f = ""] = s.trim().replace(/,/g, "").split(".");
  if (!/^\d*$/.test(w) || !/^\d*$/.test(f)) return 0n;
  const v = BigInt(w || "0") * 10_000_000n + BigInt((f + "0000000").slice(0, 7));
  return (v / 10n) * 10n;
};
const AGREEMENT = ["Offered", "Accepted", "Declined", "Withdrawn", "Ended"];

/** Status line, problem, or the next step worked out from the current state. */
function RoleStatus({ role, next }: { role: Role; next?: string }) {
  const g = useGuest();
  const job = g.jobs[role];
  const problem = g.problems[role];
  return (
    <>
      {job && <StatusLine text={job.step ? `${job.label} ${job.step}` : job.label} />}
      {!job && problem && <ProblemBox p={problem} />}
      {!job && !problem && next && <p className="note" data-testid="next-step">{next}</p>}
    </>
  );
}

const names = (ns: number[]) => ns.map((i) => `worker ${i + 1}`).join(" and ");

// ---- setup -----------------------------------------------------------------

function Setup() {
  useTitle("Run a test payroll");
  const g = useGuest();
  const [threads, setThreads] = useState("");
  const [loadError, setLoadError] = useState<Problem | null>(null);
  useEffect(() => {
    proverInfo().then((i) => setThreads(i.isolated ? `${i.threads} threads` : "one thread, which is slower because this page is not cross-origin isolated"));
  }, []);
  const busy = !!g.jobs.setup;
  return (
    <div className="wrap hero">
      <div>
        <h1>Run a test payroll</h1>
        <p className="say">Be the employer, three workers and the auditor, in this tab. The test dollars come from this project's own faucet contract; Stellar's friendbot gives each wallet XLM for fees.</p>
        <div className="row">
          <button
            className="btn"
            data-testid="create-guests"
            disabled={busy}
            onClick={() => start("setup", "setup", "Setting up:", async (ctl) => createGuestWallets(await getRpc(), 3, (s) => ctl.step(s)))}
          >
            {busy ? "Setting up…" : "Create test wallets"}
          </button>
        </div>
        <div className="key"><span>Proofs are made in your browser{threads ? ` with ${threads}` : ""}. The wallets live in this tab and disappear when you close it.</span></div>
      </div>
      <section className="sheet" aria-label="Test payroll">
        <div className="title"><h2>What you will do</h2><span>About 4 minutes</span></div>
        <ol className="steps" style={{ padding: "0 24px" }}>
          <li><div>Create company<small>A payroll vault on testnet</small></div></li>
          <li><div>Offer salaries<small>Sealed so only each worker can open theirs</small></div></li>
          <li><div>Open {monthName(PERIOD_NOW)}<small>The contract lists the workers itself</small></div></li>
          <li><div>Lock the money<small>Exactly the sum of the salaries</small></div></li>
          <li><div>Pay everyone<small>Each payment must match the signed salary</small></div></li>
        </ol>
        {busy && <StatusLine text={g.jobs.setup!.step ?? "Starting…"} />}
        {!busy && g.problems.setup && <ProblemBox p={g.problems.setup} />}
        <div className="act">
          <label>
            Or continue from a wallet backup
            <input
              type="file"
              accept="application/json"
              data-testid="load-backup"
              onChange={async (e) => {
                setLoadError(null);
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  const b = parseBackup(await f.text()) as unknown as { wallets?: Wallets };
                  if (!b.wallets) throw new Error("this backup has no guest wallets in it");
                  resetGuest();
                  setWallets(b.wallets);
                } catch (err) {
                  setLoadError(explain(err));
                }
              }}
            />
          </label>
        </div>
        {loadError && <ProblemBox p={{ ...loadError, message: "That file is not a Private Payday wallet backup." }} />}
      </section>
    </div>
  );
}

// ---- wallets from an earlier deployment ------------------------------------

/** Wallets saved with other contracts: say so, and start fresh only when asked. */
function OldDeployment({ w }: { w: Wallets }) {
  useTitle("This test payroll used earlier contracts");
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="wrap hero" data-testid="old-deployment">
      <div>
        <h1>This test payroll used earlier contracts</h1>
        <p className="say">Private Payday was deployed again on testnet with new contracts. The test wallets saved in this tab belong to the earlier ones, so this page cannot run them any more. Their test money has no value.</p>
        <div className="row">
          <button className="btn quiet" data-testid="old-download" onClick={() => download("payday-guest-wallets-earlier.json", backupText(w))}>Download the old wallet backup</button>
          {!confirming && <button className="btn" data-testid="fresh-start" onClick={() => setConfirming(true)}>Start a fresh test payroll</button>}
        </div>
        {confirming && (
          <div className="act" data-testid="fresh-confirm-box">
            <p className="note amber">This removes the old test wallets{w.company ? ", including the vault key," : ""} from this tab. Download the backup first if you want to keep them.</p>
            <div className="row">
              <button className="btn" data-testid="fresh-confirm" onClick={() => { resetGuest(); setWallets(null); }}>Remove them and start fresh</button>
              <button className="btn quiet" onClick={() => setConfirming(false)}>Keep them</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ---- employer --------------------------------------------------------------

function backupText(w: Wallets): string {
  return JSON.stringify({ kind: "payday-wallet-backup", version: 1, network: DEPLOYMENT.network.passphrase, createdAt: new Date().toISOString(), role: "employer", wallets: w }, null, 2);
}

function payRowsFromChain(items: { agreement_id: number; worker: string; status: number }[]): PayStatus[] {
  return items.map((it) => ({ agreementId: it.agreement_id, worker: it.worker, status: it.status === 1 ? "paid" : "waiting" }));
}

const PAY_WORD: Record<PayStatus["status"], { text: string; cls: string }> = {
  waiting: { text: "Waiting", cls: "" },
  proving: { text: "Making proof", cls: "pay" },
  submitting: { text: "Sending", cls: "pay" },
  paid: { text: "Paid", cls: "ok" },
  failed: { text: "Failed", cls: "bad" },
};

function Employer({ w }: { w: Wallets }) {
  const g = useGuest();
  const co = w.company;
  const chain = g.employer;
  const job = g.jobs.employer;
  const locked = !!job || vaultBusy(g);
  const [name, setName] = useState("Guest Co");
  const [salaries, setSalaries] = useState(["3250", "4100", "5000"]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  useEffect(() => {
    if (co) void refreshEmployer();
  }, [co?.vault, co?.agreements.length, co?.period]);

  if (!co) {
    return (
      <div className="work single">
        <section className="sheet" data-testid="employer">
          <div className="title"><h2>Create your company</h2><span>Step 1 of 5</span></div>
          <div className="body">
            <label>Company name <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} /></label>
            <p>This makes a payroll vault on testnet. Its key is made in your browser and leaves it only in the backup file you download.</p>
          </div>
          <RoleStatus role="employer" next="Next: create the company." />
          <div className="act">
            <p>Takes about 15 seconds, including a proof made in your browser.</p>
            <button className="btn" data-testid="create-company" disabled={!!job || !name.trim()} onClick={() => start("employer", "company", "Creating the company:", async (ctl) => { ctl.step("making a proof and sending it…"); await createCompany(await getRpc(), name.trim()); })}>
              Create company
            </button>
          </div>
        </section>
      </div>
    );
  }

  const backupDone = co.backupDownloaded || !!co.backupSkipped;
  const loaded = chain !== null;
  const statusOf = (id: number) => chain?.statuses[id];
  const offered = co.agreements;
  const accepted = offered.filter((a) => statusOf(a.id) === 1);
  const pending = offered.filter((a) => statusOf(a.id) === 0);
  const run = chain?.run ?? null;
  const items = chain?.items ?? [];
  // One paid count for the steps list, the title and the Pay button: the live
  // progress while paying, the chain otherwise.
  const rows = g.pay ?? payRowsFromChain(items);
  const paidCount = rows.filter((r) => r.status === "paid").length;
  const unpaid = rows.length - paidCount;
  const month = monthName(co.period ?? PERIOD_NOW);
  const rosterTotal = items.reduce((s, it) => s + BigInt(co.agreements.find((a) => a.id === it.agreement_id)?.v ?? "0"), 0n);

  const stepState = [
    { name: "Create company", done: backupDone, note: backupDone ? (co.backupDownloaded ? "Vault key saved" : "Backup skipped") : "Save the vault key" },
    { name: "Offer salaries", done: !!run || (offered.length > 0 && accepted.length > 0 && pending.length === 0), note: `${accepted.length} of ${w.workers.length} accepted` },
    { name: `Open ${month}`, done: !!run, note: run ? `${run.roster_len} workers on the list` : "The contract lists the workers" },
    { name: "Lock the money", done: !!run && run.status >= 2, note: run && run.status >= 2 ? `${formatAmount(BigInt(run.total), ASSET)}, fully funded` : "Exactly the sum of the salaries" },
    { name: "Pay everyone", done: run?.status === 3, note: run ? `${paidCount} of ${rows.length} paid` : "One proof per worker" },
  ];
  const now = !backupDone ? 0 : !run ? (accepted.length && !pending.length ? 2 : 1) : run.status === 0 ? 3 : run.status === 2 ? 4 : 5;
  const warn = smallTeamWarning(w.workers.length);

  const offerOne = (i: number) =>
    start("employer", "offer", `Offering a sealed salary to worker ${i + 1}:`, async (ctl) => { ctl.step("sending…"); await offerSalary(await getRpc(), i, units(salaries[i]!)); await refreshEmployer(); });
  const unoffered = w.workers.map((_, i) => i).filter((i) => !co.agreements.some((a) => a.workerIndex === i));
  const offerAll = () =>
    start("employer", "offer", "Offering sealed salaries:", async (ctl) => {
      for (const i of unoffered) {
        ctl.step(`worker ${i + 1} of ${w.workers.length}…`);
        await offerSalary(await getRpc(), i, units(salaries[i]!));
      }
      await refreshEmployer();
    });
  const doOpen = () => {
    setConfirmOpen(false);
    return start("employer", "open", `Opening ${month}:`, async (ctl) => { ctl.step("the contract builds the list of workers…"); await openRun(await getRpc()); await refreshEmployer(); });
  };
  const doFund = () =>
    start("employer", "fund", "Locking the money:", async (ctl) => { await fundRun(await getRpc(), (s) => ctl.step(s)); await refreshEmployer(); });
  const doPay = () =>
    start("employer", "pay", "Paying:", async (ctl) => { ctl.step("one proof per worker. You can switch tabs; payments keep running."); await payEveryone(await getRpc(), (r) => ctl.pay(r)); await refreshEmployer(); });

  let main: React.ReactNode = null;
  let side: string;
  if (!backupDone) {
    side = "Without this file, money locked in the vault could be lost for good. It holds the vault key and the hidden salaries.";
    main = (
      <>
        <button className="btn quiet" data-testid="skip-backup" disabled={!!job} onClick={() => updateWallets((x) => { x.company!.backupSkipped = true; })}>Skip, this is test money</button>
        <button className="btn" data-testid="download-backup" onClick={() => { download(`payday-backup-${co.vault.slice(0, 8)}.json`, backupText(getWallets()!)); updateWallets((x) => { x.company!.backupDownloaded = true; }); }}>Download vault key backup</button>
      </>
    );
  } else if (now === 1) {
    side = unoffered.length ? "Each salary is sealed to its worker. The contract stores only a commitment." : pending.length ? `Waiting for ${pending.map((a) => `worker ${a.workerIndex + 1}`).join(" and ")} to answer on their tab.` : "Nobody has accepted yet.";
    main = unoffered.length ? (
      <button className="btn" data-testid="offer-all" disabled={locked || !loaded || unoffered.some((i) => !w.workers[i]!.registered || units(salaries[i]!) <= 0n)} onClick={offerAll}>Offer all</button>
    ) : (
      <button className="btn" data-testid="open-run" disabled={locked || !loaded || accepted.length === 0} onClick={() => (pending.length ? setConfirmOpen(true) : void doOpen())}>Open {month} ({accepted.length} accepted)</button>
    );
  } else if (now === 2) {
    side = "The contract lists every worker with an accepted salary. You cannot leave anyone out.";
    main = <button className="btn" data-testid="open-run" disabled={locked || !loaded} onClick={() => (pending.length ? setConfirmOpen(true) : void doOpen())}>Open {month} ({accepted.length} accepted)</button>;
  } else if (now === 3) {
    side = `Locks exactly ${formatAmount(rosterTotal, ASSET)}, the sum of the salaries. This total becomes public.`;
    main = <button className="btn" data-testid="fund-run" disabled={locked || !loaded} onClick={doFund}>Lock {formatAmount(rosterTotal, ASSET)}</button>;
  } else if (now === 4) {
    side = job?.kind === "pay" ? "You can switch views. Payments keep running." : "Each payment needs a proof made in your browser, about 10 seconds each.";
    main = (
      <button className="btn" data-testid="pay-everyone" disabled={locked || !loaded} onClick={doPay}>
        {job?.kind === "pay" ? `Paying ${paidCount} of ${rows.length}` : `Pay everyone${unpaid ? ` (${unpaid} unpaid)` : ""}`}
      </button>
    );
  } else {
    side = "Every worker on the list is paid. Anyone can check it now.";
    main = <Go to={`/verify/${co.vault}/${co.period}`} className="btn" data-testid="verify-link">Check this payroll</Go>;
  }

  const pendingIdx = pending.map((a) => a.workerIndex);
  const nextText = !backupDone
    ? "Next: save the vault key, or skip it."
    : now === 1
      ? unoffered.length
        ? "Next: offer the salaries."
        : pending.length
          ? `Next: ${names(pendingIdx)} accept${pending.length > 1 ? "" : "s"} on their own tab.`
          : "Next: offer a salary again; nobody has accepted."
      : now === 2
        ? `Next: open ${month}.`
        : now === 3
          ? "Next: lock the money."
          : now === 4
            ? job?.kind === "pay" ? undefined : "Next: pay everyone."
            : "Done. Next: check this payroll.";
  const showPay = now >= 4 && run;
  return (
    <div className="work">
      <ol className="steps" aria-label="Payroll steps">
        {stepState.map((s, i) => (
          <li key={s.name} className={s.done ? "done" : i === now ? "now" : ""} aria-current={i === now ? "step" : undefined}>
            <div>{s.name}<small>{s.note}</small></div>
          </li>
        ))}
      </ol>
      <section className="sheet" data-testid="employer" aria-label={`${co.name} employer view`}>
        <div className="title">
          <h2>{!backupDone ? "Save the vault key" : showPay ? (run.status === 3 ? "Everyone is paid" : `Paying ${rows.length} workers`) : now === 3 ? "Lock the money" : now === 2 ? `Open ${month}` : "Offer hidden salaries"}</h2>
          <span>Vault <Out href={contractLink(co.vault)}>{short(co.vault)}</Out></span>
        </div>
        {!loaded && <StatusLine text="Reading your vault from Stellar testnet…" testid="loading-employer" />}
        {showPay ? (
          <>
            <div className="bar" aria-hidden="true"><i style={{ width: `${rows.length ? (100 * paidCount) / rows.length : 0}%` }} /></div>
            <div className="table-wrap" role="region" aria-label="Payment progress" tabIndex={0}>
              <table data-testid="pay-progress">
                <caption className="vh">Payment progress</caption>
                <thead><tr><th scope="col">Worker</th><th scope="col">Salary</th><th scope="col">Status</th></tr></thead>
                <tbody>
                  {rows.map((r) => {
                    const a = co.agreements.find((x) => x.id === r.agreementId);
                    const word = PAY_WORD[r.status];
                    return (
                      <tr key={r.agreementId}>
                        <td>Worker {(a?.workerIndex ?? 0) + 1}</td>
                        <td className="amt">{a ? formatAmount(BigInt(a.v), ASSET) : "Unknown"}</td>
                        <td className={word.cls} data-pay-status={r.status}>{r.tx ? <Out href={txLink(r.tx)}>{word.text}</Out> : word.text}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : backupDone && now <= 2 ? (
          <div className="table-wrap" role="region" aria-label="Salaries" tabIndex={0}>
            <table className="workers">
              <caption className="vh">Salaries to offer</caption>
              <thead><tr><th scope="col">Worker</th><th scope="col">Salary (PTD)</th><th scope="col">Status</th></tr></thead>
              <tbody>
                {w.workers.map((wk, i) => {
                  const a = co.agreements.find((x) => x.workerIndex === i);
                  const st = a ? statusOf(a.id) : undefined;
                  return (
                    <tr key={wk.address}>
                      <td>Worker {i + 1} <Out href={accountLink(wk.address)}><span className="vh">account </span>{short(wk.address)}</Out></td>
                      <td>
                        {a ? <span className="amt">{formatAmount(BigInt(a.v), ASSET)}</span> : (
                          <input className="amount-input" inputMode="decimal" aria-label={`Salary for worker ${i + 1}, in PTD`} value={salaries[i]} onChange={(e) => setSalaries((s) => s.map((x, j) => (j === i ? e.target.value : x)))} data-testid={`salary-${i}`} />
                        )}
                      </td>
                      <td className={st === 1 ? "ok" : st === 2 ? "bad" : st === 0 ? "pay" : ""}>
                        {a ? (st === undefined ? "Reading…" : AGREEMENT[st]) : (
                          wk.registered ? (
                            <button className="btn quiet small" disabled={locked || units(salaries[i]!) <= 0n} data-testid={`offer-${i}`} onClick={() => offerOne(i)}>Offer</button>
                          ) : (
                            "Not registered yet"
                          )
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : backupDone && now === 3 ? (
          <div className="body"><p>{run!.roster_len} workers on the list for {month}. The vault checks the amount against the sum of the signed salaries without seeing any of them.</p></div>
        ) : null}
        {warn !== "none" && backupDone && now <= 2 && <p className="note amber">With fewer than 5 workers, the public payroll total can help others guess salaries.</p>}
        {confirmOpen && (
          <div className="note warn" role="alert" data-testid="open-warning">
            <p>{pending.map((a) => `Worker ${a.workerIndex + 1}`).join(" and ")} {pending.length > 1 ? "have" : "has"} not answered the offer yet and will not be on the list for {month}. Open anyway?</p>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn quiet small" onClick={() => setConfirmOpen(false)}>Wait</button>
              <button className="btn small" data-testid="open-anyway" onClick={() => void doOpen()}>Open anyway</button>
            </div>
          </div>
        )}
        <RoleStatus role="employer" next={nextText} />
        <div className="act">
          <p>{side}</p>
          <div className="row">
            {loaded && backupDone && now <= 2 && <button className="btn quiet" data-testid="refresh" disabled={!!job} onClick={() => { clearProblem("employer"); void refreshEmployer(); }}>Refresh</button>}
            {main}
          </div>
        </div>
      </section>
    </div>
  );
}

// ---- worker ----------------------------------------------------------------

function Worker({ w, index }: { w: Wallets; index: number }) {
  const g = useGuest();
  const role: Role = `worker-${index}`;
  const wk = w.workers[index]!;
  const vault = w.company?.vault;
  const chain = g.workers[index];
  const job = g.jobs[role];
  /** null: no form; "part": the worker types an amount; "all": everything. */
  const [mode, setMode] = useState<null | "part" | "all">(null);
  const [amount, setAmount] = useState("");
  const [proving, setProving] = useState(false);
  useEffect(() => {
    void refreshWorker(index);
  }, [index, vault, w.company?.period]);

  // Everything below is read from chain, so it survives a tab switch.
  const received = chain?.payments.reduce((s, p) => s + p.amount, 0n) ?? 0n;
  const withdrawn = chain?.withdrawals.reduce((s, x) => s + x.amount, 0n) ?? 0n;
  const lastWithdrawal = chain?.withdrawals.at(-1);
  const offer = chain?.offers.at(-1);
  const hidden = chain?.withdrawable ?? 0n;
  const paid = !!chain?.roster.find((r) => r.worker === wk.address)?.paid;
  const want = mode === "all" ? hidden : amount.trim() ? units(amount) : 0n;

  const nextText = !chain || job
    ? undefined
    : !vault || !offer
      ? "Next: wait for the employer's offer."
      : offer.status === 0
        ? "Next: accept or decline the offer."
        : offer.status === 2
          ? "Declined. The employer can offer again."
          : !paid
            ? "Next: the employer opens the run, locks the money and pays."
            : hidden > 0n
              ? "Paid. You can withdraw to your account, or keep the money hidden."
              : "Done. Everything you were paid is withdrawn.";

  const doWithdraw = () =>
    start(role, "withdraw", "Withdrawing:", async (ctl) => {
      await withdrawPay(await getRpc(), index, want, (s) => ctl.step(s === "merging" ? "moving received pay into your balance…" : s === "proving" ? "making a proof in your browser…" : "sending…"));
      setMode(null);
      setAmount("");
      await refreshWorker(index);
    });

  return (
    <div className="work single">
      <section className="sheet" data-testid={`worker-${index}`} aria-label={`Worker ${index + 1} view`}>
        <div className="title">
          <h2>{chain?.payments.length ? "Your payslip" : offer ? "Your salary offer" : `Worker ${index + 1}`}</h2>
          <span>{offer ? `Agreement ${offer.id}, from ${monthName(offer.start)}` : <Out href={accountLink(wk.address)}>{short(wk.address)}</Out>}</span>
        </div>
        {!chain && <StatusLine text="Reading your offers and payments from Stellar testnet…" testid="loading-worker" />}
        {chain && !offer && <div className="empty">No offer for you yet. The employer offers salaries from the Employer tab.</div>}
        {offer && (
          <div className="big">
            {offer.review.ok ? (
              <>
                <strong data-testid="salary">{formatAmount(offer.review.v, ASSET)}</strong>
                <p>
                  {paid ? "Paid, and equal to the salary you signed. " : "Your hidden salary, opened in this browser. "}
                  Only you and the employer can open it. The company's auditor and this demo's default worker auditor can read payments to you.
                </p>
              </>
            ) : (
              <p className="problem" data-testid="refused"><b>Do not accept: {offer.review.reason}.</b></p>
            )}
            <p data-testid="agreement-status">Status: {AGREEMENT[offer.status]?.toLowerCase()}</p>
          </div>
        )}
        {chain && chain.roster.length > 0 && (
          <div className="table-wrap" role="region" aria-label="Payslip" tabIndex={0}>
            <table>
              <caption className="vh">Workers in this run</caption>
              <thead><tr><th scope="col">Worker</th><th scope="col">Salary</th><th scope="col">Status</th></tr></thead>
              <tbody>
                {chain.roster.map((r) => {
                  const mine = r.worker === wk.address;
                  const i = w.workers.findIndex((x) => x.address === r.worker);
                  return (
                    <tr key={r.worker}>
                      <td>Worker {i + 1}{mine ? " (you)" : ""}</td>
                      <td>{mine && offer?.review.ok ? <span className="amt">{formatAmount(offer.review.v, ASSET)}</span> : <Cover label="Hidden salary" />}</td>
                      <td className={r.paid ? "ok" : "pay"}>{r.paid ? "Paid" : "Waiting"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {chain && chain.payments.length > 0 && (
          <div className="table-wrap" role="region" aria-label="Your balance" tabIndex={0}>
            <table data-testid="balance">
              <caption className="vh">Your money</caption>
              <tbody>
                <tr><td>Received</td><td className="amt" data-testid="received">{formatAmount(received, ASSET)}</td></tr>
                {withdrawn > 0n && <tr><td>Withdrawn to your account (public)</td><td className="amt" data-testid="withdrawn">{formatAmount(withdrawn, ASSET)}</td></tr>}
                <tr>
                  <td>Still hidden{chain.balanceOk ? ", matches your confidential balance on chain" : ""}</td>
                  <td className="amt" data-testid="still-hidden">{chain.balanceOk ? formatAmount(hidden, ASSET) : "Unknown"}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {chain && chain.payments.length > 0 && !chain.balanceOk && (
          <p className="note amber">Your balance on chain does not match the payments Stellar RPC still keeps (about 7 days). Load a wallet backup to read older payments.</p>
        )}
        {lastWithdrawal && !mode && (
          <p className="note" data-testid="withdraw-result">
            Withdrew {formatAmount(lastWithdrawal.amount, ASSET)} to your account. <Out href={txLink(lastWithdrawal.txHash)}>See the withdrawal</Out>
          </p>
        )}
        {mode && (
          <div className="body" data-testid="withdraw-form">
            {mode === "all" ? (
              <p className="note amber" style={{ padding: "10px 14px" }} data-testid="withdraw-all-warning">
                <b>Withdrawing everything makes {formatAmount(hidden, ASSET)} public on Stellar.</b> If that is your whole salary, anyone can now read your salary.
              </p>
            ) : (
              <>
                <p><b>The amount you withdraw becomes public on Stellar.</b> Withdrawing your full salary reveals it.</p>
                <label>
                  Amount to withdraw, in PTD (up to {formatAmount(hidden, ASSET)})
                  <input className="amount-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="withdraw-amount" />
                </label>
              </>
            )}
          </div>
        )}
        {proving && paid && offer?.review.ok && vault && (
          <div className="body" data-testid="proof-warning">
            <p className="note amber" style={{ padding: "10px 14px" }}>
              <b>Anyone who gets this file can read your salary for this agreement, in every month it covers. You can't take it back.</b>
            </p>
            <p>The file holds your salary and the value that opens it on chain, and where to find your agreement. It holds no key. Whoever you give it to can check it at <Go to="/proof">Check a salary proof</Go>, and can forward it.</p>
            <div className="row">
              <button className="btn quiet" onClick={() => setProving(false)}>Cancel</button>
              <button
                className="btn"
                data-testid="proof-download"
                onClick={() => {
                  const rv = offer.review;
                  if (!rv.ok) return;
                  const period = w.company?.period ?? PERIOD_NOW;
                  download(
                    `payday-salary-proof-${period}.json`,
                    makeSalaryProof({ network: DEPLOYMENT.network.passphrase, factory: C.factory, vault, period, agreement_id: offer.id, worker: wk.address, v: rv.v, rA: rv.rA }),
                  );
                  setProving(false);
                }}
              >
                Download the proof
              </button>
            </div>
          </div>
        )}
        <RoleStatus role={role} next={nextText} />
        <div className="act">
          {offer?.status === 0 ? (
            <>
              <p>Accepting signs this exact hidden salary. The employer cannot change it alone.</p>
              <div className="row">
                <button className="btn quiet" disabled={!!job} onClick={() => start(role, "decline", "Declining:", async (ctl) => { ctl.step("sending…"); await declineOffer(await getRpc(), vault!, wk, offer.id); await Promise.all([refreshWorker(index), refreshEmployer()]); })}>Decline</button>
                <button className="btn" disabled={!!job || !offer.review.ok} onClick={() => start(role, "accept", "Accepting:", async (ctl) => { ctl.step("you sign the exact hidden salary…"); await acceptOffer(await getRpc(), vault!, wk, offer.id); await Promise.all([refreshWorker(index), refreshEmployer()]); })}>Accept</button>
              </div>
            </>
          ) : mode ? (
            <>
              <p>Moving money to your wallet makes that amount public.</p>
              <div className="row">
                <button className="btn quiet" disabled={!!job} onClick={() => { setMode(null); setAmount(""); }}>Cancel</button>
                <button className="btn" data-testid="withdraw-confirm" disabled={!!job || want <= 0n || want > hidden} onClick={doWithdraw}>
                  {want > 0n ? `Withdraw ${formatAmount(want, ASSET)}` : "Withdraw"}
                </button>
              </div>
            </>
          ) : (
            <>
              <p>{hidden > 0n ? "Moving money to your wallet makes that amount public." : "Payments arrive here after the employer pays."}</p>
              <div className="row">
                <button className="btn quiet" disabled={!!job} onClick={() => { clearProblem(role); void refreshWorker(index); }}>Refresh</button>
                {paid && offer?.review.ok && !proving && <button className="btn quiet" data-testid="prove-salary" disabled={!!job} onClick={() => setProving(true)}>Prove my salary</button>}
                {hidden > 0n && chain?.balanceOk && (
                  <>
                    <button className="btn quiet" data-testid="withdraw-all" disabled={!!job} onClick={() => setMode("all")}>Withdraw all</button>
                    <button className="btn" data-testid="withdraw-open" disabled={!!job} onClick={() => setMode("part")}>Withdraw</button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

// ---- auditor ---------------------------------------------------------------

function Auditor({ w }: { w: Wallets }) {
  const g = useGuest();
  const co = w.company;
  const [key, setKey] = useState(co?.auditorSecret ?? "");
  const [vault, setVault] = useState(co?.vault ?? "");
  const [period, setPeriod] = useState(String(co?.period ?? PERIOD_NOW));
  const [rows, setRows] = useState<{ agreementId: number | null; worker: string; amount: bigint; tx: string }[] | null>(null);
  const [total, setTotal] = useState<{ run: bigint; sum: bigint } | null>(null);
  const job = g.jobs.auditor;

  const load = () =>
    start("auditor", "audit", "Reading payments:", async (ctl) => {
      ctl.step("decrypting with the auditor key…");
      const rpc = await getRpc();
      const vc = new VaultClient(rpc, vault);
      const r = await vc.run(Number(period));
      const events = await fetchRunEvents(rpc, vault, C.token);
      const settledTx = new Map<string, number>();
      for (const e of events) {
        if (e.contractId !== vault) continue;
        const t = e.topics.map((x) => scValToNative(xdr.ScVal.fromXDR(x, "base64")));
        if (t[0] === "item_settled" && Number(t[1]) === Number(period)) settledTx.set(e.txHash, Number(t[2]));
      }
      const audited = decryptForAuditor(events.filter((e) => settledTx.has(e.txHash)), vault, C.token, BigInt("0x" + key.replace(/^0x/, "")));
      const out = audited.map((a) => ({ agreementId: settledTx.get(a.txHash) ?? null, worker: a.to, amount: a.amount, tx: a.txHash }));
      setRows(out);
      setTotal({ run: BigInt(r.total), sum: out.reduce((s, x) => s + x.amount, 0n) });
    });

  const workerName = (a: string) => {
    const i = w.workers.findIndex((x) => x.address === a);
    return i >= 0 ? `Worker ${i + 1}` : short(a);
  };
  return (
    <div className="work single">
      <section className="sheet" data-testid="auditor" aria-label="Auditor view">
        <div className="title"><h2>Auditor's copy</h2><span>Can read amounts, cannot move money</span></div>
        <div className="body">
          <div className="row">
            <label>Auditor key <input type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} /></label>
            <label>Vault <input value={vault} onChange={(e) => setVault(e.target.value)} spellCheck={false} /></label>
            <label>Payroll month (YYYYMM) <input value={period} onChange={(e) => setPeriod(e.target.value)} inputMode="numeric" size={7} /></label>
          </div>
          {Number(period) > 0 && <p>{monthName(Number(period))}</p>}
        </div>
        {rows && (
          <div className="table-wrap" role="region" aria-label="Payments the auditor can read" tabIndex={0}>
            <table data-testid="audit-table">
              <caption className="vh">Payments read with the auditor key</caption>
              <thead><tr><th scope="col">Worker</th><th scope="col">Amount</th><th scope="col">Payment</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.tx}><td>{workerName(r.worker)}</td><td className="amt">{formatAmount(r.amount, ASSET)}</td><td><Out href={txLink(r.tx)}>View</Out></td></tr>
                ))}
              </tbody>
              {total && (
                <tfoot>
                  <tr>
                    <td>Total</td>
                    <td>{formatAmount(total.sum, ASSET)}</td>
                    <td className={total.sum === total.run ? "ok" : "bad"} style={{ fontSize: 16 }} data-testid="audit-total">{total.sum === total.run ? "Matches the run" : `Does not match the run total of ${formatAmount(total.run, ASSET)}`}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
        {rows?.length === 0 && <div className="empty">No payments in this run yet.</div>}
        <RoleStatus role="auditor" next={rows ? undefined : "Next: show the amounts."} />
        <div className="act">
          <p>{rows ? "The file contains salaries. Keep it private." : "The key reads every payment this vault made."}</p>
          <div className="row">
            {rows && (
              <button
                className="btn quiet"
                data-testid="export-csv"
                onClick={() =>
                  download(
                    `payday-audit-${vault.slice(0, 8)}-${period}.csv`,
                    ["agreement_id,worker,amount_units,amount,transaction", ...rows.map((r) => `${r.agreementId},${r.worker},${r.amount},${formatAmount(r.amount, { ...ASSET, symbol: "" }).replace(/,/g, "")},${r.tx}`)].join("\n") + "\n",
                    "text/csv",
                  )
                }
              >
                Download CSV
              </button>
            )}
            <button className="btn" data-testid="audit" disabled={!!job || !key || !vault} onClick={load}>Show amounts</button>
          </div>
        </div>
      </section>
    </div>
  );
}

/** "Setup is not finished: worker 3 is not registered…" */
function unregisteredText(w: Wallets): string {
  const missing = w.workers.flatMap((x, i) => (x.registered ? [] : [`worker ${i + 1}`]));
  return `Setup is not finished: ${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} not registered on the confidential token yet.`;
}

// ---- page ------------------------------------------------------------------

export function GuestPage() {
  const w = useWallets();
  const g = useGuest();
  const [role, setRole] = useState<Role>("employer");
  useTitle(w?.company ? `${w.company.name}, ${monthName(w.company.period ?? PERIOD_NOW)}` : "Run a test payroll");
  const tabs = useMemo(() => (w ? ([["employer", "Employer"], ...w.workers.map((_, i) => [`worker-${i}`, `Worker ${i + 1}`]), ["auditor", "Auditor"]] as [Role, string][]) : []), [w]);
  if (!w) return <Setup />;
  if (w.factory !== C.factory) return <OldDeployment w={w} />;
  const empJob = g.jobs.employer;
  const payDone = g.pay?.filter((r) => r.status === "paid").length ?? 0;
  const live = (id: Role) => {
    const j = g.jobs[id];
    if (!j || id === role) return null;
    if (id === "employer" && j.kind === "pay" && g.pay) return `paying ${payDone} of ${g.pay.length}`;
    return "working";
  };
  return (
    <div className="wrap">
      <div className="head">
        <div>
          <h1 className="page-title" style={{ fontSize: 32 }}>{w.company ? `${w.company.name}, ${monthName(w.company.period ?? PERIOD_NOW)}` : "Your test payroll"}</h1>
          <p>Test wallets in this tab. They disappear when you close it.</p>
        </div>
        <div className="roles" role="group" aria-label="View as" data-testid="roles">
          {tabs.map(([id, label]) => (
            <button key={id} aria-pressed={role === id} onClick={() => setRole(id)} data-testid={`role-${id}`}>
              {label}
              {live(id) && <span className="live" data-testid={`live-${id}`}>{live(id)}</span>}
            </button>
          ))}
        </div>
      </div>
      {g.jobs.setup && <StatusLine text={`${g.jobs.setup.label} ${g.jobs.setup.step ?? ""}`} />}
      {!g.jobs.setup && w.workers.some((x) => !x.registered) && (
        <section className="sheet" style={{ marginBottom: 24 }} aria-label="Setup not finished">
          {g.problems.setup && <ProblemBox p={g.problems.setup} />}
          <div className="act">
            <p>{unregisteredText(w)}</p>
            <button className="btn" data-testid="finish-setup" onClick={() => start("setup", "setup", "Finishing setup:", async (ctl) => finishGuestSetup(await getRpc(), (s) => ctl.step(s)))}>Finish setting up</button>
          </div>
        </section>
      )}
      {role === "employer" && <Employer key="employer" w={w} />}
      {role.startsWith("worker-") && <Worker key={role} w={w} index={Number(role.split("-")[1])} />}
      {role === "auditor" && <Auditor key="auditor" w={w} />}
      <section className="sheet" style={{ marginBottom: 60 }} aria-label="Wallet backup">
        <div className="title"><h2>Wallet backup</h2><span>For reading older payments later</span></div>
        <div className="act">
          <p>Stellar RPC keeps events for about 7 days. The backup holds keys and salaries: keep it private.</p>
          <div className="row">
            <button className="btn quiet" disabled={!!empJob} onClick={() => { if (confirm("Forget these test wallets in this tab?")) { resetGuest(); setWallets(null); } }}>Forget guest wallets</button>
            <button className="btn quiet" onClick={() => download("payday-guest-wallets.json", backupText(w))} data-testid="download-wallets">Download wallet backup</button>
          </div>
        </div>
      </section>
    </div>
  );
}
