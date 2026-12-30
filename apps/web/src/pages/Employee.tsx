// The employee dashboard: every company this wallet joined, offers to sign, and the pay. The balance
// belongs to the account and the token, so it is shown once per token, however many companies pay into it.
import { useEffect, useState } from "react";
import type { Deployment } from "@payday/core";
import { agreementsOf, currentOffer, declineOfferAs, depOf, signOffer, unit, workerOffers, type OfferView } from "../lib/engine.ts";
import { useJob } from "../lib/job.ts";
import { SIGN_WARNING } from "../lib/keys.ts";
import type { Company } from "../lib/roles.ts";
import { getRpc } from "../lib/rpc.ts";
import { companyInfo, useRoles } from "../lib/use-roles.ts";
import type { Connection } from "../lib/wallet.ts";
import { Btn, Panel, PayrollHead, Skel, SkelPanel, short } from "../components/kit.tsx";
import { useTitle } from "../components/ui.tsx";
import { InvitePanel, NoCompany, RolesPending, WalletOnly, useLastRole } from "./Dashboard.tsx";
import { useWalletSession } from "./payroll/WalletPayroll.tsx";
import { MyPay, OfferCard, OfferSkeleton, jobOf } from "./payroll/Worker.tsx";

type State = "waiting" | "offer" | "signed" | "declined" | "ended";
interface Job extends Company {
  name: string;
  state: State;
  id?: number;
}

/** Where the worker is with a company, from their agreements there. */
export function stateOf(agreements: { id: number; status: number }[]): { state: State; id?: number } {
  const o = currentOffer(agreements);
  if (o) return { state: o.status === 0 ? "offer" : o.status === 1 ? "signed" : "declined", id: o.id };
  return { state: agreements.some((a) => a.status === 4) ? "ended" : "waiting" };
}

const TEXT: Record<State, [string, string]> = {
  waiting: ["Waiting for an offer", "wait-t"],
  offer: ["Offer to sign", "wait-t"],
  signed: ["Signed", "ok-t"],
  declined: ["Declined", "bad-t"],
  ended: ["Ended", ""],
};

export function EmployeePage() {
  return <WalletOnly role="employee">{(c) => <Area c={c} />}</WalletOnly>;
}

/** Name and state of each company, read every few seconds. A company that can't be read keeps its last state. */
function useJobs(address: string, companies: Company[], tick: number) {
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  const [failed, setFailed] = useState(false);
  const key = companies.map((c) => c.vault).join();
  useEffect(() => {
    let live = true;
    const load = async () => {
      const rpc = await getRpc();
      const got = await Promise.allSettled(companies.map(async (c): Promise<Job> => {
        const [info, a] = await Promise.all([companyInfo(c.vault), agreementsOf(rpc, c.vault, address)]);
        return { ...c, name: info.name, ...stateOf(a) };
      }));
      if (!live) return;
      setFailed(got.some((g) => g.status === "rejected"));
      setJobs((old) => ({ ...old, ...Object.fromEntries(got.flatMap((g) => (g.status === "fulfilled" ? [[g.value.vault, g.value]] : []))) }));
    };
    const go = () => void load().catch(() => live && setFailed(true));
    go();
    const t = setInterval(go, 6000);
    return () => {
      live = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, key, tick]);
  return { jobs, failed };
}

function Area({ c }: { c: Connection }) {
  useTitle("My pay");
  const s = useRoles(c.address, true)!;
  const companies = s.roles.employee;
  const [tick, setTick] = useState(0);
  const [adding, setAdding] = useState(false);
  const { jobs, failed } = useJobs(c.address, companies, tick);
  useLastRole(c.address, "employee", companies.length > 0);
  if (!companies.length) return s.status === "ready" ? <NoCompany c={c} role="employee" /> : <RolesPending s={s} title="My pay" />;
  const tokens = [...new Set(companies.map((x) => x.factory))];
  return (
    <div className="wrap" data-testid="employee-home">
      <PayrollHead title="My pay" sub={`With your wallet, ${short(c.address)}`} />
      <div className="table-wrap" role="region" aria-label="Companies" tabIndex={0}>
        <table className="t plain fixed-t jobs-t" data-testid="companies">
          <thead><tr><th scope="col">Company</th><th scope="col">Status</th><th scope="col">Paid in</th></tr></thead>
          <tbody>
            {companies.map((x) => {
              const j = jobs[x.vault];
              return (
                <tr key={x.vault}>
                  <th scope="row">{j?.name ?? <Skel w={120} />}</th>
                  <td className={j ? TEXT[j.state][1] : undefined} data-testid={j ? `state-${j.state}` : undefined}>{j ? TEXT[j.state][0] : <Skel w={90} />}</td>
                  <td>{unit(depOf(x.factory))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="soft small dash-note">{failed ? "Stellar testnet did not answer. The page keeps trying." : <>A company is missing? Open your invite link once to add the company here. {!adding && <Btn kind="link" onClick={() => setAdding(true)} testid="invite-add-company">Paste the link</Btn>}</>}</p>
      {adding && <InvitePanel />}
      {tokens.map((f) => {
        const known = companies.filter((x) => x.factory === f).map((x) => jobs[x.vault]);
        if (known.some((j) => !j)) return failed ? null : <SkelPanel key={f} rows={2} />;
        return <TokenPay key={f} d={depOf(f)} jobs={known as Job[]} onChange={() => setTick((n) => n + 1)} title={tokens.length > 1} />;
      })}
    </div>
  );
}

/** Offers and pay in one token. */
function TokenPay({ d, jobs, onChange, title }: { d: Deployment; jobs: Job[]; onChange: () => void; title: boolean }) {
  const { me, keys, acct, unlock, unlockJob } = useWalletSession(d.contracts.token);
  const [opened, setOpened] = useState<Record<string, OfferView>>({});
  const live = jobs.filter((j) => j.state === "offer" || j.state === "signed");
  const key = live.map((j) => `${j.vault}:${j.id}:${j.state}`).join();
  useEffect(() => {
    if (!acct || !key) return setOpened({});
    let on = true;
    const load = async () => {
      const rpc = await getRpc();
      const all = await Promise.all(live.map(async (j) => [j.vault, (await workerOffers(rpc, j.vault, me!.address, acct.keys)).find((o) => o.id === j.id)] as const));
      if (on) setOpened(Object.fromEntries(all.filter((x): x is [string, OfferView] => !!x[1])));
    };
    void load().catch(() => undefined);
    const t = setInterval(() => void load().catch(() => undefined), 6000);
    return () => {
      on = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acct, key]);
  const offers = jobs.filter((j) => j.state === "offer");
  const paying = jobs.filter((j) => j.state === "signed" || j.state === "ended");
  if (!me || (!offers.length && !paying.length)) return null;
  return (
    <section className="dash-h" aria-label={`Pay in ${unit(d)}`}>
      {title && <h2 className="h3">{unit(d)}</h2>}
      {offers.length > 0 && !acct ? (
        <Panel testid="offer-locked" job={unlockJob} foot={SIGN_WARNING} action={<Btn onClick={unlock} loading={!!unlockJob.busy || !!keys} wallet testid="unlock-offer">{offers.length === 1 ? "Unlock my offer" : "Unlock my offers"}</Btn>}>
          <p className="soft">{offers.map((o) => o.name).join(", ")} sent you a salary offer. Your wallet's key message opens the amount in this page.</p>
        </Panel>
      ) : offers.map((j) => (opened[j.vault] ? <Offer key={j.vault} d={d} job={j} offer={opened[j.vault]!} who={me} keys={acct!.keys} onDone={onChange} /> : <OfferSkeleton key={j.vault} />))}
      {paying.length > 0 && (offers.length === 0 || acct) && (
        <MyPay key={d.contracts.token} d={d} who={me} keys={acct?.keys ?? null} jobs={paying.map((j) => jobOf(j.vault, j.name, opened[j.vault]))} others={[]} onUnlock={unlock} unlockJob={unlockJob} wallet={keys} />
      )}
    </section>
  );
}

function Offer({ d, job, offer, who, keys, onDone }: { d: Deployment; job: Job; offer: OfferView; who: NonNullable<ReturnType<typeof useWalletSession>["me"]>; keys: Parameters<typeof signOffer>[3]; onDone: () => void }) {
  const run = useJob(`offer:${job.vault}`);
  return (
    <OfferCard
      d={d}
      company={job.name}
      offer={offer}
      job={run}
      onSign={() => void run.run("Signing…", async () => { await signOffer(await getRpc(), who, job.vault, keys, offer.id); onDone(); })}
      onDecline={() => void run.run("Declining…", async () => { await declineOfferAs(await getRpc(), who, job.vault, offer.id); onDone(); })}
    />
  );
}
