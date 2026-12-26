// Small shared pieces of the interface.
import { useEffect, type ReactNode } from "react";
import { navigate } from "../lib/router.ts";
import { clearProblem, type Shown } from "../lib/problem.ts";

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

/**
 * The app's one error, over the footer of the panel where the action
 * happened (it does not move the page). It says what happened, whether
 * anything was sent, and one next step; technical text is behind Details.
 */
/**
 * The app's one error, in the footer note of the panel where the action
 * happened, at the note's reserved height: it covers no button and moves
 * nothing. What happened and the next step, in at most two lines; the
 * technical text opens above the footer on request.
 */
export function ProblemInline({ shown, testid = "error" }: { shown: Shown; testid?: string }) {
  const p = shown.p;
  const soft = p.declined || p.info;
  return (
    <div className={`pin${soft ? " soft-note" : ""}`} role={soft ? "status" : "alert"} data-testid={p.declined ? "declined" : testid}>
      <p className="pin-text" title={`${p.message}${p.next ? ` ${p.next}` : ""}`}>
        <b>{p.message}</b>
        {p.next ? ` ${p.next}` : ""}
      </p>
      <span className="pin-acts">
        {shown.retry && (
          <button type="button" className="b b-link" onClick={shown.retry} data-testid="try-again">
            Try again
          </button>
        )}
        {p.details && (
          <details className="pin-details">
            <summary>Details</summary>
            <pre>{p.details}</pre>
          </details>
        )}
        <button type="button" className="x" aria-label="Close this message" onClick={() => clearProblem(shown.scope)} data-testid="close-error">
          <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 4l10 10M14 4 4 14" stroke="currentColor" strokeWidth="2.2" /></svg>
        </button>
      </span>
    </div>
  );
}

/** The same error as an overlay, for places without a panel footer (the header, the underpay slip). */
export function ProblemSlot({ shown, testid = "error" }: { shown: Shown; testid?: string }) {
  const p = shown.p;
  const soft = p.declined || p.info;
  return (
    <div className={`problem2${soft ? " soft-note" : ""}`} role={soft ? "status" : "alert"} data-testid={p.declined ? "declined" : testid}>
      <p>
        <b>{p.message}</b>
        {p.next ? ` ${p.next}` : ""}
      </p>
      <div className="problem2-act">
        {shown.retry && (
          <button type="button" className="b b-quiet b-small" onClick={shown.retry} data-testid="try-again">
            Try again
          </button>
        )}
        <button type="button" className="x" aria-label="Close this message" onClick={() => clearProblem(shown.scope)} data-testid="close-error">
          <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4 4l10 10M14 4 4 14" stroke="currentColor" strokeWidth="2.2" /></svg>
        </button>
      </div>
      {p.details && (
        <details>
          <summary>Details</summary>
          <pre>{p.details}</pre>
        </details>
      )}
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
