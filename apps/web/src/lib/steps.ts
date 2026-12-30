import type { Book } from "./book.ts";
import type { ChainState } from "./chain-state.ts";

/** Which step the payroll is at, from chain. */
export function stepOf(b: Book | null, c: ChainState | null): number {
  if (!b?.company || !c) return 0;
  const offered = b.team.filter((m) => m.agreementId);
  const signed = offered.filter((m) => c.agreements[m.agreementId!]?.status === 1);
  // A declined offer is settled: the month goes on with those who signed.
  const waiting = offered.filter((m) => c.agreements[m.agreementId!]?.status === 0);
  // A later month starts on Team, to add or leave out workers, until the employer continues.
  const later = b.mode === "wallet" && !c.run && c.opened;
  if (later && b.teamReady !== b.period) return 0;
  const confirmed = later && b.teamReady === b.period;
  if (!signed.length || (!confirmed && (waiting.length || offered.length < b.team.filter((m) => m.worker).length))) return 0;
  if (!c.run || c.run.status === 0 || c.run.status === 1) return 1;
  if (c.run.status === 2) return 2;
  return 3;
}
