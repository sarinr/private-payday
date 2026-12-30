// The saved wallet shows at once after a reload (no flash of "Connect wallet") and is checked without
// a popup. A wallet with several roles switches here; "Viewing as" exists only in the demo.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Go, ProblemSlot } from "./ui.tsx";
import { short } from "./kit.tsx";
import { connectWallet, disconnectWallet, useConnection } from "../lib/wallet.ts";
import { explain } from "../lib/errors.ts";
import { clearProblem, showProblem, useProblem } from "../lib/problem.ts";
import { useBook } from "../lib/book.ts";
import { setView, useView, viewName } from "../lib/view.ts";
import { areaOf } from "../lib/area.ts";
import { useAudits } from "../lib/audits.ts";
import type { Role } from "../lib/roles.ts";
import { navigate } from "../lib/router.ts";
import { useRoles } from "../lib/use-roles.ts";
import { WalletStatus } from "./WalletStatus.tsx";

interface Item {
  key: string;
  text: string;
  on?: boolean;
  act: () => void;
  radio?: boolean;
}

export function Menu({ label, items, testid, mark }: { label: ReactNode; items: Item[]; testid: string; mark?: "wait" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    addEventListener("mousedown", close);
    addEventListener("keydown", close);
    return () => {
      removeEventListener("mousedown", close);
      removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button type="button" className="hbtn" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)} data-testid={testid}>
        {mark && <span className="dot wait" aria-hidden="true" />}
        {label} <span className="caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <ul className="menu-list" role="menu">
          {items.map((i) => (
            <li key={i.key} role="none">
              <button type="button" role={i.radio ? "menuitemradio" : "menuitem"} aria-checked={i.radio ? !!i.on : undefined} onClick={() => { i.act(); setOpen(false); }} data-testid={`${testid}-${i.key}`}>
                {i.text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Connect wallet": the Kit's picker. Closing the picker is not an error. */
export function ConnectButton({ testid = "connect", className = "hbtn outline", label = "Connect wallet", onConnected }: { testid?: string; className?: string; label?: string; onConnected?: () => void }) {
  const [busy, setBusy] = useState(false);
  async function go() {
    clearProblem();
    setBusy(true);
    try {
      await connectWallet();
      onConnected?.();
    } catch (e) {
      const p = explain(e);
      if (!p.declined && !p.cancelled) showProblem({ scope: "wallet", p });
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" className={`${className} has-spin${busy ? " is-loading" : ""}`} onClick={go} disabled={busy} aria-busy={busy || undefined} data-testid={testid}>
      <span className={busy ? "b-face off" : "b-face"}>{label === "Connect wallet" ? <>Connect<span className="lbl-long"> wallet</span></> : label}</span>
      {busy && <span className="b-spin" aria-hidden="true" />}
    </button>
  );
}

/** "Viewing as", in the demo only: this page plays the employer, the workers and the auditor. */
function ViewingAs() {
  const book = useBook();
  const view = useView();
  if (book?.mode !== "temp" || !book.company) return null;
  const items: Item[] = [
    { key: "employer", text: "Employer", radio: true, on: view === "employer", act: () => setView("employer") },
    ...book.workers.map((_, i) => ({ key: `worker${i + 1}`, text: `Worker ${i + 1}`, radio: true, on: view === `worker:${i}`, act: () => setView(`worker:${i}`) })),
    { key: "auditor", text: "Auditor", radio: true, on: view === "auditor", act: () => setView("auditor") },
  ];
  return <Menu label={<><span className="lbl-vh">Viewing as </span>{viewName(view)}</>} items={items} testid="viewing-as" />;
}

const ROLES: [Role, string][] = [["employer", "Employer"], ["employee", "Employee"], ["auditor", "Auditor"]];

/** Switches dashboards when the wallet has more than one role. */
function RoleSwitch({ address, path }: { address: string; path: string }) {
  const s = useRoles(address)!;
  const audits = useAudits();
  const has: Record<Role, boolean> = { employer: s.roles.employer.length > 0, employee: s.roles.employee.length > 0, auditor: audits.length > 0 };
  const mine = ROLES.filter(([r]) => has[r]);
  if (mine.length < 2) return null;
  const at = ROLES.find(([r]) => path.startsWith(`/${r}`))?.[0];
  return <Menu label={ROLES.find(([r]) => r === at)?.[1] ?? "Role"} testid="role" items={mine.map(([r, text]) => ({ key: r, text, radio: true, on: r === at, act: () => navigate(`/${r}`) }))} />;
}

export function Header({ path }: { path: string }) {
  const conn = useConnection();
  const problem = useProblem("wallet");
  const [copied, setCopied] = useState(false);
  const here = (p: boolean) => (p ? { "aria-current": "page" as const } : {});
  const demo = areaOf(path) === "demo";
  const dashboard = /^\/(employer|employee|auditor|dashboard)(\/|$)/.test(path);
  const items: Item[] = conn ? [
    { key: "copy", text: copied ? "Address copied" : "Copy address", act: () => void navigator.clipboard?.writeText(conn.address).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }, () => undefined) },
    { key: "disconnect", text: "Disconnect wallet", act: () => void disconnectWallet() },
  ] : [];
  const wallet = conn ? <Menu label={short(conn.address)} items={items} testid="wallet-menu" mark={conn.status === "ok" || conn.status === "checking" ? undefined : "wait"} /> : <ConnectButton onConnected={() => path === "/" && navigate("/dashboard")} />;
  return (
    <header className="wrap top2">
      <Go to="/" className="brand"><i aria-hidden="true" />Private Payday</Go>
      <nav aria-label="Main">
        {conn && !demo ? <Go to="/dashboard" {...here(dashboard)}>Dashboard</Go> : <Go to="/demo" {...here(demo)}>Try the demo</Go>}
        <Go to="/check" {...here(path === "/check" || path === "/proof" || path.startsWith("/verify/"))}>Check</Go>
        {conn && !demo && <RoleSwitch address={conn.address} path={path} />}
      </nav>
      <div className="hright">
        <span className="net">Stellar testnet</span>
        {demo && <span className="demo-tag" data-testid="demo-label">Demo</span>}
        <span className="hslot">{demo ? <DemoSlot wallet={wallet} /> : wallet}</span>
      </div>
      {problem ? <div className="hproblem"><ProblemSlot shown={problem} /></div> : <WalletStatus />}
    </header>
  );
}

/** With temporary accounts the demo shows whose view it is; the wallet plays no part there. */
function DemoSlot({ wallet }: { wallet: ReactNode }) {
  const book = useBook();
  return book?.mode === "temp" ? <ViewingAs /> : <>{wallet}</>;
}
