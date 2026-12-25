// Shared pieces of the 0.2 interface (the approved design's structure).
// Every account, vault and transaction shown is a link to Stellar Expert.
import { useEffect, useState, type ReactNode } from "react";
import { accountLink, contractLink, txLink } from "../config.ts";
import { Mark } from "./ui.tsx";

export const short = (a: string) => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

/** An account or contract address, shortened, linked to Stellar Expert. */
export function Addr({ id, full, testid }: { id: string; full?: boolean; testid?: string }) {
  const href = id.startsWith("C") ? contractLink(id) : accountLink(id);
  return (
    <a href={href} target="_blank" rel="noreferrer" className="addr" title={id} data-testid={testid}>
      {full ? id : short(id)}
      <span className="vh"> (opens Stellar Expert)</span>
    </a>
  );
}

/** A transaction link. */
export function Tx({ hash, children = "View", testid }: { hash: string; children?: ReactNode; testid?: string }) {
  return (
    <a href={txLink(hash)} target="_blank" rel="noreferrer" data-testid={testid}>
      {children}
      <span className="vh"> transaction {short(hash)} on Stellar Expert</span>
    </a>
  );
}

/** A screen's main card: title, body, and a footer bar with a note and one main button. */
export function Panel({ title, children, foot, action, testid, aside }: { title?: ReactNode; children?: ReactNode; foot?: ReactNode; action?: ReactNode; testid?: string; aside?: boolean }) {
  return (
    <section className={`panel${aside ? " panel-aside" : ""}`} data-testid={testid}>
      {(title || children) && (
        <div className="panel-body">
          {title && <h2 className="panel-title">{title}</h2>}
          {children}
        </div>
      )}
      {(foot || action) && (
        <div className="panel-foot">
          <div className="panel-note">{foot}</div>
          {action}
        </div>
      )}
    </section>
  );
}

export function Btn({ children, onClick, kind = "main", disabled, testid, type = "button" }: { children: ReactNode; onClick?: () => void; kind?: "main" | "quiet" | "stop" | "link"; disabled?: boolean; testid?: string; type?: "button" | "submit" }) {
  return (
    <button type={type} className={`b b-${kind}`} onClick={onClick} disabled={disabled} data-testid={testid}>
      {children}
    </button>
  );
}

/** The four employer steps. */
export const STEPS = ["Team", "Money", "Payday", "Paid"] as const;
export function Steps({ at }: { at: number }) {
  return (
    <ol className="steps2" aria-label="Payroll steps">
      {STEPS.map((s, i) => (
        <li key={s} className={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
          <span aria-hidden="true">{i < at ? <Mark kind="ok" /> : i + 1}</span>
          {s}
          {i < at && <span className="vh"> (done)</span>}
        </li>
      ))}
    </ol>
  );
}

/** A large choice card (start screen). */
export function Choice({ title, text, selected, onSelect, testid }: { title: string; text: string; selected: boolean; onSelect: () => void; testid?: string }) {
  return (
    <button type="button" role="radio" aria-checked={selected} className={`choice${selected ? " on" : ""}`} onClick={onSelect} data-testid={testid}>
      <strong>{title}</strong>
      <span>{text}</span>
    </button>
  );
}

/** The title block of a payroll screen. */
export function PayrollHead({ title, sub, right }: { title: string; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="phead">
      <div>
        <h1>{title}</h1>
        {sub && <p className="soft">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

/** Loading, waiting and empty states share one look. */
export function Wait({ text, testid = "busy" }: { text: string; testid?: string }) {
  return (
    <div className="wait" role="status" data-testid={testid}>
      <span className="spin" aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}

export function Empty({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {text && <p className="soft">{text}</p>}
      {action}
    </div>
  );
}

/** Seconds until `at` (unix seconds), ticking. */
export function useCountdown(at: number | undefined): number | undefined {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (at === undefined) return;
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, [at]);
  return at === undefined ? undefined : Math.max(0, at - now);
}

export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** "31 January" style date from unix seconds. */
export const dayMonth = (t: number) => new Date(t * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
export const monthName = (period: number) => new Date(Date.UTC(Math.floor(period / 100), (period % 100) - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** A token amount in base units (7 decimals) as "4,200.00". */
export function money(v: bigint, decimals = 7): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const unit = 10n ** BigInt(decimals);
  const whole = a / unit;
  const cents = ((a % unit) * 100n) / unit;
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}.${cents.toString().padStart(2, "0")}`;
}

/** Parses "4,200.00" or "4200" into base units; null if invalid. */
export function parseMoney(s: string, decimals = 7): bigint | null {
  const t = s.replace(/,/g, "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [w, f = ""] = t.split(".");
  return BigInt(w!) * 10n ** BigInt(decimals) + BigInt((f + "00").slice(0, 2)) * 10n ** BigInt(decimals - 2);
}
