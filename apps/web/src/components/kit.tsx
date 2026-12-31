// Every account, vault and transaction shown is a link: contracts to Stellar Lab, the rest to Stellar Expert.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { accountLink, contractLink, txLink } from "../config.ts";
import { useWalletAsking } from "../lib/wallet.ts";
import type { Job } from "../lib/job.ts";
import { Mark, ProblemInline } from "./ui.tsx";

export const short = (a: string) => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

/** An account or contract address, shortened, linked to its explorer page. */
export function Addr({ id, full, testid }: { id: string; full?: boolean; testid?: string }) {
  const href = id.startsWith("C") ? contractLink(id) : accountLink(id);
  return (
    <a href={href} target="_blank" rel="noreferrer" className="addr" title={id} data-testid={testid}>
      {full ? id : short(id)}
      <span className="vh"> (opens {id.startsWith("C") ? "Stellar Lab" : "Stellar Expert"})</span>
    </a>
  );
}

export function Tx({ hash, children = "View", testid }: { hash: string; children?: ReactNode; testid?: string }) {
  return (
    <a href={txLink(hash)} target="_blank" rel="noreferrer" data-testid={testid}>
      {children}
      <span className="vh"> transaction {short(hash)} on Stellar Expert</span>
    </a>
  );
}

/**
 * A screen's main card: title, body, and a footer bar with a note and one
 * main button. While a long action runs, its current step replaces the note
 * (the note's height is reserved, so nothing moves). The action's error shows
 * over the footer, inside the panel.
 */
export function Panel({ title, children, foot, action, testid, aside, job, className }: { title?: ReactNode; children?: ReactNode; foot?: ReactNode; action?: ReactNode; testid?: string; aside?: boolean; job?: Job; className?: string }) {
  const step = job?.busy && job.long ? job.busy : null;
  const problem = job?.problem;
  return (
    <section className={`panel${aside ? " panel-aside" : ""}${className ? ` ${className}` : ""}`} data-testid={testid} aria-busy={job?.busy ? true : undefined}>
      {(title || children) && (
        <div className="panel-body">
          {title && <h2 className="panel-title">{title}</h2>}
          {children}
        </div>
      )}
      {(foot || action || job) ? (
        <div className={`panel-foot${problem ? (problem.p.declined || problem.p.info ? " has-note" : " has-problem") : ""}`}>
          {problem ? (
            <div className="panel-note"><ProblemInline shown={problem} /></div>
          ) : (
            <div className="panel-note" role={step ? "status" : undefined} data-testid={step ? "step" : undefined}>{step ? <span className="note-step">{step}</span> : foot}</div>
          )}
          {action}
        </div>
      ) : null}
    </section>
  );
}

/**
 * A button. `loading` shows a small spinner inside it, at the same size, and
 * disables it; when the wallet must approve, it says "Approve in wallet"
 * (`wallet` reserves the width for that text).
 */
export function Btn({ children, onClick, kind = "main", disabled, testid, type = "button", loading, wallet }: { children: ReactNode; onClick?: () => void; kind?: "main" | "quiet" | "stop" | "link"; disabled?: boolean; testid?: string; type?: "button" | "submit"; loading?: boolean; wallet?: boolean }) {
  const asking = useWalletAsking();
  // A link button keeps the width of its own word (its underline too): it shows only the spinner.
  const approve = wallet && kind !== "link";
  const face = loading ? (approve && asking ? "approve" : "spin") : "label";
  return (
    <button type={type} className={`b b-${kind}${loading ? " is-loading" : ""}`} onClick={onClick} disabled={disabled || loading} aria-busy={loading || undefined} data-testid={testid}>
      <span className="b-stack">
        <span className={face === "label" ? "b-face" : "b-face off"}>{children}</span>
        {approve && <span className={face === "approve" ? "b-face" : "b-face off"} aria-hidden={face !== "approve"} data-testid={face === "approve" ? "approve-in-wallet" : undefined}>Approve in wallet</span>}
      </span>
      {face === "spin" && <span className="b-spin" aria-hidden="true" />}
    </button>
  );
}

/** A grey block of a given size; nothing is read out. */
export function Skel({ w = "100%", h = "1.1em", style }: { w?: number | string; h?: number | string; style?: CSSProperties }) {
  return <span className="skel" style={{ width: w, height: h, ...style }} aria-hidden="true" />;
}

/** Wraps skeletons: one "Loading" for screen readers. */
export function Loading({ children, label = "Loading", testid = "loading" }: { children: ReactNode; label?: string; testid?: string }) {
  return (
    <div className="loading" role="status" aria-label={label} data-testid={testid}>
      {children}
    </div>
  );
}

/** Lines of text standing in for a paragraph. */
export function SkelLines({ n = 2, last = "60%" }: { n?: number; last?: string }) {
  return (
    <span className="skel-lines" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => <Skel key={i} w={i === n - 1 ? last : "100%"} />)}
    </span>
  );
}

/** A panel's skeleton: same paddings, title, body rows and footer as the real panel. */
export function SkelPanel({ rows = 3, table, foot = true, big, testid }: { rows?: number; table?: boolean; foot?: boolean; big?: boolean; testid?: string }) {
  return (
    <Loading testid={testid ?? "loading"}>
      <section className="panel">
        <div className="panel-body">
          <Skel w="45%" h={32} style={{ display: "block", marginBottom: 18 }} />
          {big && <Skel w={220} h={64} style={{ display: "block", marginBottom: 12 }} />}
          {table ? (
            <div className="skel-table">
              {Array.from({ length: rows + 1 }, (_, i) => <span key={i}><Skel w="30%" /><Skel w="20%" /><Skel w="25%" /></span>)}
            </div>
          ) : (
            <SkelLines n={rows} />
          )}
        </div>
        {foot && (
          <div className="panel-foot">
            <div className="panel-note"><Skel w="70%" /></div>
            <Skel w={170} h={52} />
          </div>
        )}
      </section>
    </Loading>
  );
}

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
export function PayrollHead({ title, sub, right, titleNode }: { title: string; sub?: ReactNode; right?: ReactNode; titleNode?: ReactNode }) {
  return (
    <div className="phead">
      <div>
        {titleNode ?? <h1>{title}</h1>}
        {sub && <p className="soft">{sub}</p>}
      </div>
      {right}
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

/** "3:42", or "1:03:42" with hours. */
export const mmss = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
};

/** "28 December 2026, 14:05 GMT+5:30": a moment in the viewer's own time zone. */
export const dateTime = (t: number) => new Date(t * 1000).toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });

/** A value a person uses outside the page (an address, a link): shown whole, with a Copy button. */
/** The state of a copy button: the last text copied, or the one the browser refused to copy. */
export function useCopy() {
  const [s, setS] = useState<{ text: string; ok: boolean } | null>(null);
  useEffect(() => {
    if (!s?.ok) return;
    const t = setTimeout(() => setS(null), 2500);
    return () => clearTimeout(t);
  }, [s]);
  const copy = (text: string) => void (navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("no clipboard"))).then(() => setS({ text, ok: true }), () => setS({ text, ok: false }));
  return {
    copy,
    failed: (text: string) => s?.text === text && !s.ok,
    label: (text: string, idle: string) => (s?.text !== text ? idle : s.ok ? "Copied" : "Couldn't copy"),
  };
}

export function CopyText({ value, label, testid }: { value: string; label: string; testid?: string }) {
  const [copied, setCopied] = useState<false | "Copied" | "Selected: press Ctrl+C">(false);
  const box = useRef<HTMLElement>(null);
  // Where the clipboard is refused, the text is selected for the person to copy.
  const selectIt = () => {
    const r = document.createRange();
    r.selectNodeContents(box.current!);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(r);
    setCopied("Selected: press Ctrl+C");
  };
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <span className="copy-row" data-testid={testid}>
      <code ref={box} className="link-box" aria-label={label}>{value}</code>
      <button type="button" className="b b-quiet b-small" onClick={() => void (navigator.clipboard?.writeText(value) ?? Promise.reject()).then(() => setCopied("Copied"), selectIt)} data-testid={testid ? `${testid}-copy` : undefined}>
        {copied === "Copied" ? "Copied" : "Copy"}
      </button>
      <span className={copied && copied !== "Copied" ? "soft small" : "vh"} role="status">{copied === "Copied" ? `${label} copied` : copied || ""}</span>
    </span>
  );
}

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

/** An asset amount with two decimals and its symbol, as "10,150.50 PTD". */
export const amountWith = (units: bigint, asset: { symbol: string; decimals: number }) => `${money(units, asset.decimals)}${asset.symbol ? ` ${asset.symbol}` : ""}`;

/** Parses "4,200.00" or "4200" into base units; null if invalid. */
export function parseMoney(s: string, decimals = 7): bigint | null {
  const t = s.replace(/,/g, "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [w, f = ""] = t.split(".");
  return BigInt(w!) * 10n ** BigInt(decimals) + BigInt((f + "00").slice(0, 2)) * 10n ** BigInt(decimals - 2);
}

/** A modal dialog holding a panel: opening it moves nothing on the page. */
export function Modal({ open, onClose, children, label, testid }: { open: boolean; onClose: () => void; children: ReactNode; label: string; testid?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="dlg2" aria-label={label} onClose={onClose} data-testid={testid}>
      {open && children}
    </dialog>
  );
}
