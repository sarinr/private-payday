// What the dashboards share: the panel for guests, the first screens of a wallet without a company, and
// /dashboard, which opens the right page.
import { useEffect, useState, type ReactNode } from "react";
import { FactoryClient, VaultClient } from "@payday/core";
import { NEW, NEW_CIRCLE } from "../config.ts";
import { savedTeam, setBook } from "../lib/book.ts";
import { useJob } from "../lib/job.ts";
import { dashboardOf, parseInvite, type Role } from "../lib/roles.ts";
import { navigate } from "../lib/router.ts";
import { getRpc } from "../lib/rpc.ts";
import { lookForRoles, noteCompany, noteLast, useRoles, type RolesState } from "../lib/use-roles.ts";
import { SIGN_WARNING } from "../lib/keys.ts";
import { keysOfCompany } from "../lib/wallet-keys.ts";
import { isAway, useConnection, type Connection } from "../lib/wallet.ts";
import { ConnectButton } from "../components/Header.tsx";
import { Btn, Panel, PayrollHead, SkelPanel } from "../components/kit.tsx";
import { Go, useTitle } from "../components/ui.tsx";
import { newWalletBook } from "./payroll/WalletPayroll.tsx";

const TITLE = { employer: "Pay your team", employee: "My pay" };

/** A guest on a dashboard: one short panel. */
function GuestPanel({ role }: { role: "employer" | "employee" }) {
  useTitle(TITLE[role]);
  return (
    <div className="wrap">
      <PayrollHead title={TITLE[role]} />
      <Panel testid="guest-panel" foot={<span>No wallet? <Go to="/demo">Try the demo</Go></span>} action={<ConnectButton className="b b-main" testid="guest-connect" />}>
        <p className="soft">{role === "employer" ? "Connect your wallet to create a company or open yours." : "Connect your wallet to see your offers and your pay."}</p>
      </Panel>
    </div>
  );
}

/** A page of the wallet area: a guest sees the connect panel, and a wallet on another account sees nothing of this one. */
export function WalletOnly({ role, children }: { role: "employer" | "employee"; children: (c: Connection) => ReactNode }) {
  const c = useConnection();
  if (!c) return <GuestPanel role={role} />;
  if (isAway(c.status)) return <Away status={c.status} />;
  return <div key={c.address}>{children(c)}</div>;
}

/** The wallet is not on the connected account: nothing of that account is shown. */
export function Away({ status }: { status: Connection["status"] }) {
  const title = status === "other" ? "Your wallet is on another account" : "Your account is not open";
  useTitle(title);
  return (
    <div className="wrap">
      <PayrollHead title={title} />
      <p className="soft" data-testid="away">Choose at the top how to go on.</p>
    </div>
  );
}

/** While roles are looked up, and when that failed. Never says there is no company because of a read error. */
export function RolesPending({ s, title }: { s: RolesState; title: string }) {
  return (
    <div className="wrap">
      <PayrollHead title={title} sub={s.status === "looking" ? <span role="status" data-testid="looking">Looking for your company…</span> : undefined} />
      {s.status === "failed" ? (
        <Panel title="Stellar testnet did not answer" testid="roles-failed" foot="We don't know yet whether this wallet has a company here." action={<Btn onClick={() => lookForRoles(s.address)} testid="roles-retry">Try again</Btn>}>
          <p className="soft">Nothing is lost.</p>
        </Panel>
      ) : (
        <SkelPanel rows={3} />
      )}
    </div>
  );
}

/** A wallet with no company on this page. The employer makes or finds one; an employee opens an invite. */
export function NoCompany({ c, role }: { c: Connection; role: "employer" | "employee" }) {
  const title = TITLE[role];
  useTitle(title);
  return (
    <div className="wrap" data-testid="no-company">
      <PayrollHead title={title} />
      {role === "employee" ? <InvitePanel /> : <><CreatePanel /><FindPanel c={c} /></>}
    </div>
  );
}

/** A wallet with no company at all: which of the two pages it wants. */
function ChooseRole() {
  useTitle("Get started");
  return (
    <div className="wrap" data-testid="choose-role">
      <PayrollHead title="Get started" />
      <Panel title="Pay a team" foot="For employers." action={<Btn onClick={() => navigate("/employer")} testid="choose-employer">Pay a team</Btn>}>
        <p className="soft">Create a company, or find the one you have.</p>
      </Panel>
      <Panel title="Get paid" foot="For employees." action={<Btn kind="quiet" onClick={() => navigate("/employee")} testid="choose-employee">Get paid</Btn>}>
        <p className="soft">Open the invite link from your employer.</p>
      </Panel>
    </div>
  );
}

function CreatePanel() {
  return (
    <Panel title="Create a company" foot="You approve every step in your wallet." action={<Btn onClick={() => navigate("/employer/payroll")} testid="create-start">Create a company</Btn>}>
      <p className="soft">Invite your team, agree salaries, and pay everyone on payday.</p>
    </Panel>
  );
}

/** Paste an invite link to open it. */
export function InvitePanel() {
  const [link, setLink] = useState("");
  const [bad, setBad] = useState(false);
  return (
    <form onSubmit={(e) => { e.preventDefault(); const i = parseInvite(link); if (i) navigate(`/join#v=${i.vault}&i=${i.invite}`); else setBad(true); }}>
      <Panel title="I have an invite" foot="Your employer sends you the link." action={<Btn kind="quiet" type="submit" disabled={!link.trim()} testid="invite-open">Open the invite</Btn>}>
        <label className="lbl" htmlFor="invite-link">Invite link</label>
        <input id="invite-link" className="inp" value={link} onChange={(e) => { setLink(e.target.value); setBad(false); }} spellCheck={false} autoComplete="off" aria-invalid={bad} aria-describedby="invite-link-err" data-testid="invite-link" />
        <p id="invite-link-err" className="err small" role={bad ? "alert" : undefined}>{bad ? "That is not a complete invite link. Ask your employer to copy it again." : "\u00a0"}</p>
      </Panel>
    </form>
  );
}

/** A company made in another browser, or longer ago than RPC keeps events. */
function FindPanel({ c }: { c: Connection }) {
  const job = useJob("find-company");
  const [none, setNone] = useState(false);
  const find = () =>
    job.run("Approve the key message in your wallet…", async (step) => {
      setNone(false);
      const rpc = await getRpc();
      const found: { vault: string; factory: string }[] = [];
      // The message names the token, so each currency has its own.
      for (const [d, name] of [[NEW, "test dollar"], [NEW_CIRCLE, "USDC"]] as const) {
        step(`Approve the key message for your ${name} company…`);
        const f = new FactoryClient(rpc, d.contracts.factory);
        const vault = await keysOfCompany(c, d.contracts.token, async (keys) => {
          step(`Looking for your ${name} company…`);
          const v = await f.vaultAddress(c.address, await keys.companySalt(0));
          return (await f.isCompany(v)) ? v : null;
        });
        if (vault) found.push({ vault, factory: d.contracts.factory });
      }
      if (!found.length) return setNone(true);
      for (const x of found) noteCompany(c.address, "employer", x);
      navigate("/employer");
    }, { long: true });
  return (
    <Panel
      title="Find my company"
      testid="find"
      job={job}
      foot={none ? <span data-testid="find-none">This wallet has no company here, in test dollars or USDC.</span> : <b>{SIGN_WARNING}</b>}
      action={<Btn kind="quiet" onClick={() => void find()} loading={!!job.busy} wallet testid="find-company">Find my company</Btn>}
    >
      <p className="soft">For a company you made in another browser. 2 approvals in your wallet: one message for each currency.</p>
    </Panel>
  );
}

/** Opens a saved company in this tab: its public details from the chain, names from this browser. */
export async function openFromChain(address: string, c: { vault: string; factory: string }) {
  const co = await new VaultClient(await getRpc(), c.vault).company();
  setBook(newWalletBook(address, c.factory, { name: co.name, vault: c.vault, auditorId: co.auditor_id }, savedTeam(c.vault)));
}

/** /dashboard, and the old /payroll, for a connected wallet: its dashboard, or two choices when it has no company. */
export function ToDashboard() {
  const c = useConnection()!;
  const s = useRoles(c.address, true)!;
  const to = dashboardOf(s.roles);
  useEffect(() => {
    if (s.status === "ready" && to) navigate(to, true);
  }, [s.status, to]);
  if (s.status === "ready" && !to) return <ChooseRole />;
  return <RolesPending s={s} title="Dashboard" />;
}

/** Remembers the dashboard that was used last. */
export function useLastRole(address: string, role: Role, has: boolean) {
  useEffect(() => {
    if (has) noteLast(address, role);
  }, [address, role, has]);
}
