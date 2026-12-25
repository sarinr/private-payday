// Header: brand, Payroll and Check, the network, and either the wallet button
// or, with temporary accounts, "Viewing as" to switch roles.
import { useEffect, useRef, useState } from "react";
import { Go } from "./ui.tsx";
import { short } from "./kit.tsx";
import { useConnection, disconnectWallet } from "../lib/wallet.ts";
import { useBook } from "../lib/book.ts";
import { setView, useView, viewName } from "../lib/view.ts";
import { WalletDialog } from "./WalletDialog.tsx";

function Menu({ label, items, testid }: { label: string; items: { key: string; text: string; on: boolean; act: () => void }[]; testid: string }) {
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
        {label} <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <ul className="menu-list" role="menu">
          {items.map((i) => (
            <li key={i.key} role="none">
              <button type="button" role="menuitemradio" aria-checked={i.on} onClick={() => { i.act(); setOpen(false); }} data-testid={`${testid}-${i.key}`}>
                {i.text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Header({ path }: { path: string }) {
  const conn = useConnection();
  const book = useBook();
  const temp = book?.mode === "temp" ? book : null;
  const view = useView();
  const [dialog, setDialog] = useState(false);
  const here = (p: boolean) => (p ? { "aria-current": "page" as const } : {});
  const onPayroll = path.startsWith("/payroll") || path === "/guest";
  let right;
  if (temp && onPayroll && temp.company) {
    const items = [
      { key: "employer", text: "Employer", on: view === "employer", act: () => setView("employer") },
      ...temp.workers.map((_, i) => ({ key: `worker${i + 1}`, text: `Worker ${i + 1}`, on: view === `worker:${i}`, act: () => setView(`worker:${i}`) })),
      { key: "auditor", text: "Auditor", on: view === "auditor", act: () => setView("auditor") },
    ];
    right = <Menu label={`Viewing as ${viewName(view)}`} items={items} testid="viewing-as" />;
  } else if (conn) {
    right = <Menu label={short(conn.address)} items={[{ key: "disconnect", text: "Disconnect wallet", on: false, act: () => void disconnectWallet() }]} testid="wallet-menu" />;
  } else {
    right = (
      <button type="button" className="hbtn outline" onClick={() => setDialog(true)} data-testid="connect">
        Connect wallet
      </button>
    );
  }
  return (
    <header className="wrap top2">
      <Go to="/" className="brand"><i aria-hidden="true" />Private Payday</Go>
      <nav aria-label="Main">
        <Go to="/payroll" {...here(onPayroll || path === "/join")}>Payroll</Go>
        <Go to="/check" {...here(path === "/check" || path === "/proof" || path.startsWith("/verify/"))}>Check</Go>
      </nav>
      <span className="net">Stellar testnet</span>
      {right}
      {dialog && <WalletDialog onClose={() => setDialog(false)} />}
    </header>
  );
}
