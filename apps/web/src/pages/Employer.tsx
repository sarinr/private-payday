// Public data only: the key message is asked for to show salaries or to take a step, never on load.
import { useEffect, useState } from "react";
import { VaultClient, type Run } from "@payday/core";
import { NEW, NEW_CIRCLE } from "../config.ts";
import { openCompany, setBook, updateBook, useBook } from "../lib/book.ts";
import { useActors } from "../lib/actors.tsx";
import { useChain } from "../lib/chain-state.ts";
import { PERIOD_NOW, depOf, unit } from "../lib/engine.ts";
import { useJob } from "../lib/job.ts";
import { openedMonths } from "../lib/months.ts";
import { navigate } from "../lib/router.ts";
import { getRpc } from "../lib/rpc.ts";
import { canOfferAgain, memberState, nextStep, offerAgain, paydayLine, teamCounts, type MemberState } from "../lib/steps.ts";
import { noteCompany, useRoles } from "../lib/use-roles.ts";
import type { Connection } from "../lib/wallet.ts";
import { AuditorAccess } from "../components/AuditorAccess.tsx";
import { Menu } from "../components/Header.tsx";
import { Addr, Btn, Panel, PayrollHead, Skel, SkelPanel, money, monthName, useCountdown } from "../components/kit.tsx";
import { Cover, Go, useTitle } from "../components/ui.tsx";
import { NoCompany, RolesPending, WalletOnly, openFromChain, useLastRole } from "./Dashboard.tsx";
import { PaydayWhen, WorkerName, useEmployerSync } from "./payroll/Employer.tsx";
import { EmployerSession, WalletPay, newWalletBook } from "./payroll/WalletPayroll.tsx";

export function EmployerPage({ steps }: { steps: boolean }) {
  return <WalletOnly role="employer">{(c) => <EmployerSession><Area c={c} steps={steps} /></EmployerSession>}</WalletOnly>;
}

function Area({ c, steps }: { c: Connection; steps: boolean }) {
  const book = useBook();
  const s = useRoles(c.address, true)!;
  const job = useJob("open-company");
  const mine = s.roles.employer;
  // A new company being made (its currency is chosen) is not replaced by a saved one on its own page.
  const open = !book && mine.length ? mine[0]! : !steps && !book?.company && mine.length ? mine[0]! : null;
  useEffect(() => {
    if (open && !job.busy && !job.problem) void job.run("Opening your company…", () => openFromChain(c.address, open), { retry: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open?.vault]);
  const vault = book?.company?.vault;
  useEffect(() => {
    if (vault) noteCompany(c.address, "employer", { vault, factory: book!.factory });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault, c.address]);
  useLastRole(c.address, "employer", !!vault);

  if (open) return <div className="wrap"><PayrollHead title="Your company" sub={job.problem ? undefined : "Looking for your company…"} />{job.problem ? <Panel title="Your company" job={job} /> : <SkelPanel rows={3} />}</div>;
  if (!book && s.status !== "ready") return <RolesPending s={s} title={steps ? "Create a company" : "Your company"} />;
  if (steps) return <WalletPay />;
  return vault ? <Home c={c} /> : <NoCompany c={c} role="employer" />;
}

const STATE: Record<MemberState, [string, string]> = { invited: ["Invited", "wait-t"], joined: ["Joined", ""], offered: ["Offered", "wait-t"], signed: ["Signed", "ok-t"], declined: ["Declined", "bad-t"] };
const RUN = ["Open", "Cancelled", "Money locked", "Paid", "Closed, not everyone was paid"];

function useMonths(vault: string, mark: string): Run[] | null {
  const [runs, setRuns] = useState<Run[] | null>(null);
  useEffect(() => {
    let live = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    const load = () => void getRpc().then((rpc) => openedMonths(new VaultClient(rpc, vault))).then((r) => live && setRuns(r), () => { if (live) t = setTimeout(load, 5000); });
    load();
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [vault, mark]);
  return runs;
}

function Home({ c }: { c: Connection }) {
  const book = useBook()!;
  const company = book.company!;
  const actors = useActors();
  const { chain, error } = useChain();
  const { roles } = useRoles(c.address)!;
  const period = book.period ?? PERIOD_NOW;
  const run = chain?.run ?? null;
  const months = useMonths(company.vault, `${run?.status}:${run?.settled}`);
  const left = useCountdown(run && run.status === 2 ? Number(run.pay_by) : undefined);
  useTitle(company.name);
  useEmployerSync(chain);

  const n = teamCounts(book, chain);
  const next = chain ? nextStep(book, chain, monthName(period), Math.floor(Date.now() / 1000)) : null;
  const counts = ([["invited", n.invited], ["joined", n.joined], ["offered", n.offered], ["signed", n.signed], ["declined", n.declined]] as const).filter(([k, x]) => x > 0 || k === "invited" || k === "offered" || k === "signed").map(([k, x]) => `${x} ${k}`).join(", ");
  const other = [NEW, NEW_CIRCLE].find((d) => !roles.employer.some((x) => x.factory === d.contracts.factory));
  const switchTo = (factory: string) => { openCompany(c.address, factory); location.reload(); };
  const startIn = (factory: string) => { openCompany(c.address, factory, newWalletBook(c.address, factory)); location.assign("/employer/payroll"); };
  const openMonth = (p: number) => { setBook({ ...book, period: p }); navigate("/employer/payroll"); };
  return (
    <div className="wrap" data-testid="employer-home">
      <PayrollHead
        title={company.name}
        sub={<><Addr id={company.vault} /> · {unit()}</>}
        right={roles.employer.length > 1 ? <Menu label={unit()} testid="company-menu" items={roles.employer.map((x) => ({ key: unit(depOf(x.factory)), text: `Company in ${unit(depOf(x.factory))}`, radio: true, on: x.vault === company.vault, act: () => x.vault !== company.vault && switchTo(x.factory) }))} /> : undefined}
      />
      {!chain && error ? (
        <Panel title="Stellar testnet did not answer" testid="chain-failed" foot="The page keeps trying."><p className="soft">Your company is on Stellar, so nothing is lost.</p></Panel>
      ) : !chain ? <SkelPanel rows={3} big /> : (
        <Panel title={monthName(period)} testid="overview" foot={next!.note} action={<Btn onClick={() => navigate("/employer/payroll")} testid="next-step">{next!.text}</Btn>}>
          <div className="two">
            <div>
              {run?.status === 2 ? <PaydayWhen at={Number(run.pay_by)} left={left ?? 0} /> : <><p className="big3" data-testid="payday-line">{paydayLine(run)[0]}</p><p className="soft">{paydayLine(run)[1]}</p></>}
            </div>
            <div>
              <p className="big3" data-testid="locked">{run && run.status === 2 ? `${money(BigInt(run.total))} ${unit()}` : "None"}</p>
              <p className="soft">{run && run.status === 2 ? "Money locked. This total is public." : "Money locked"}</p>
              <p className="soft" data-testid="counts">Team: {counts}</p>
            </div>
          </div>
        </Panel>
      )}

      <div className="row between dash-h">
        <h2 className="h3">Team</h2>
        {actors.locked && book.team.some((m) => m.agreementId) && <Btn kind="link" onClick={actors.unlock} loading={!!actors.unlockJob?.busy} testid="unlock">Show salaries</Btn>}
      </div>
      {actors.locked && actors.unlockJob?.problem && <Panel job={actors.unlockJob} />}
      {book.team.length === 0 ? (chain ? <p className="soft">No workers yet.</p> : <Skel w="60%" />) : (
        <div className="table-wrap" role="region" aria-label="Team" tabIndex={0}>
          <table className="t plain fixed-t dash-t" data-testid="team-table">
            <thead><tr><th scope="col">Worker</th><th scope="col">Status</th><th scope="col">Salary, {unit()}</th></tr></thead>
            <tbody>
              {book.team.map((m, i) => {
                const st = memberState(m, chain);
                return (
                  <tr key={m.agreementId ?? m.invite ?? i}>
                    <th scope="row"><WorkerName m={m} /></th>
                    <td className={STATE[st][1]}>{chain || !m.agreementId ? STATE[st][0] : <Skel w={70} />}{chain && canOfferAgain(m, chain) && <>{" "}<Btn kind="link" onClick={() => { updateBook((b) => offerAgain(b, i)); navigate("/employer/payroll"); }} testid="offer-again">Offer again</Btn></>}</td>
                    <td>{!m.agreementId ? "—" : m.v ? money(BigInt(m.v)) : <Cover label="Hidden salary" />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="row between dash-h"><h2 className="h3">Months</h2></div>
      {months === null ? <Skel w="60%" /> : months.length === 0 ? <p className="soft">No month was opened yet.</p> : (
        <div className="table-wrap" role="region" aria-label="Months" tabIndex={0}>
          <table className="t plain fixed-t months-t" data-testid="months-table">
            <thead><tr><th scope="col">Month</th><th scope="col">Status</th><th scope="col">Total, {unit()}</th><th scope="col">Paid</th><th scope="col">Check</th></tr></thead>
            <tbody>
              {[...months].reverse().map((r) => (
                <tr key={Number(r.period)}>
                  <th scope="row"><Btn kind="link" onClick={() => openMonth(Number(r.period))}>{monthName(Number(r.period))}</Btn></th>
                  <td className={r.status === 3 ? "ok-t" : r.status === 4 ? "bad-t" : "wait-t"}>{RUN[r.status]}</td>
                  <td>{r.status >= 2 ? money(BigInt(r.total)) : "—"}</td>
                  <td>{r.settled} of {r.roster_len}</td>
                  <td><Go to={`/verify/${company.vault}/${Number(r.period)}`}>Check</Go></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="dash-h"><AuditorAccess /></div>
      {other && <p className="small"><Btn kind="link" onClick={() => startIn(other.contracts.factory)} testid="other-currency">Create a company in {unit(other)}</Btn></p>}
    </div>
  );
}
