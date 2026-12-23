// Small shared pieces of the interface.
import { useEffect, type ReactNode } from "react";
import { navigate } from "../lib/router.ts";
import type { Problem } from "../lib/errors.ts";

export const OZ_ZK_LINK = "https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/confidential/README.md#zero-knowledge-setting";

/** A hidden amount. Nothing sits behind the pattern: no number, no title, no label with a value. */
export function Cover({ label = "Hidden amount" }: { label?: string }) {
  return <span className="tint" role="img" aria-label={label} />;
}

/** An in-app link that changes the path without reloading. */
export function Go({ to, children, className, ...rest }: { to: string; children: ReactNode; className?: string; "data-testid"?: string; "aria-current"?: "page" }) {
  return (
    <a href={to} className={className} {...rest} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); navigate(to); }}>
      {children}
    </a>
  );
}

/** A link that leaves the site: new tab, no referrer. */
export function Out({ href, children, ...rest }: { href: string; children: ReactNode; "data-testid"?: string }) {
  return <a href={href} target="_blank" rel="noreferrer" {...rest}>{children}</a>;
}

export function StatusLine({ text, testid = "busy" }: { text: string; testid?: string }) {
  return (
    <div className="status" role="status" data-testid={testid}>
      <span className="spin" aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}

export function ProblemBox({ p, testid = "error" }: { p: Problem; testid?: string }) {
  return (
    <div className="problem" role="alert" data-testid={testid}>
      <p><b>{p.message}</b>{p.next ? ` ${p.next}` : ""}</p>
      <details>
        <summary>Details</summary>
        <pre>{p.details}</pre>
      </details>
    </div>
  );
}

export function Mark({ kind }: { kind: "ok" | "bad" | "wait" | "skip" | "checking" }) {
  const path = kind === "ok" ? "M3 9.5 7.2 14 15 4.5" : kind === "bad" ? "M4 4l10 10M14 4 4 14" : kind === "wait" ? "M9 4v6l4 2" : kind === "skip" ? "M4 9h10" : "M9 9m-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0";
  return (
    <svg className="mark" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

/** Sets the document title while a page is shown. */
export function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · Private Payday`;
  }, [title]);
}
