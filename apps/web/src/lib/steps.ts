import type { Book, Member } from "./book.ts";
import type { ChainState } from "./chain-state.ts";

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

export type MemberState = "invited" | "joined" | "offered" | "signed" | "declined";

export function memberState(m: Member, c: ChainState | null): MemberState {
  const a = m.agreementId ? c?.agreements[m.agreementId] : undefined;
  if (a?.status === 1) return "signed";
  if (a?.status === 2) return "declined";
  if (m.agreementId) return "offered";
  return m.worker || (m.invite && c?.joins[m.invite]?.length) ? "joined" : "invited";
}

/** A declined worker can get another offer until the month is opened. */
export const canOfferAgain = (m: Member, c: ChainState | null) => !!m.worker && memberState(m, c) === "declined" && (!c!.run || c!.run.status === 1);

/** The row goes back to "joined", without the declined agreement: the next offer is a new one. */
export function offerAgain(b: Book, i: number): void {
  const { name, invite, worker } = b.team[i]!;
  b.team[i] = { name, ...(invite ? { invite } : {}), worker };
  // The team is not settled any more, also for a month that was confirmed.
  b.teamReady = undefined;
}

export function teamCounts(b: Book, c: ChainState | null): Record<MemberState, number> {
  const n = { invited: 0, joined: 0, offered: 0, signed: 0, declined: 0 };
  for (const m of b.team) n[memberState(m, c)]++;
  return n;
}

export function nextStep(b: Book, c: ChainState, month: string, now: number): { text: string; note: string } {
  const step = stepOf(b, c);
  if (step === 0) {
    const n = teamCounts(b, c);
    const ready = b.team.filter((m) => m.worker && !m.agreementId).length;
    if (ready) return { text: ready === 1 ? "Send the offer" : `Send ${ready} offers`, note: "Workers joined and wait for an offer." };
    if (n.joined) return { text: "Confirm who joined", note: "Check the address before you send an offer." };
    if (n.offered) return { text: "Open the team", note: `Waiting for ${n.offered === 1 ? "1 signature" : `${n.offered} signatures`}.` };
    if (n.signed) return { text: `Continue to ${month}`, note: "The team carries over. You can add workers first." };
    return { text: "Add a worker", note: n.invited ? "Waiting for workers to join from their invite links." : "Workers join from an invite link." };
  }
  if (step === 1) return { text: `Lock ${month}'s pay`, note: c.run?.status === 1 ? "This month was cancelled. Locking its pay opens it again." : "Everyone who gets paid this month has signed." };
  if (step === 2) {
    const due = now >= Number(c.run!.pay_by);
    if (c.plan && c.plan.armed_at > 0n) return due ? { text: "Pay now", note: "Payday is open." } : { text: "Open payday", note: "Payday is set. The payments can't be changed." };
    if (c.plan) return { text: "Finish payday", note: "The plan is signed. Its payments still need to be checked." };
    return due || c.run!.settled > 0 ? { text: "Pay now", note: "This month is paid one payment at a time." } : { text: "Prepare payday", note: "The money is locked. Workers are protected once payday is set." };
  }
  return { text: "Open the payments", note: c.run!.status === 4 ? paidOf(c.run!, month) : `Everyone is paid for ${month}.` };
}

/** "2 of 3 were paid for January 2027." */
export const paidOf = (r: { settled: number; roster_len: number }, month: string) => `${r.settled} of ${r.roster_len} ${r.roster_len === 1 ? "was" : "were"} paid for ${month}.`;

export function paydayLine(r: { status: number; settled: number; roster_len: number } | null): [string, string] {
  if (r?.status === 3) return ["Paid", "Everyone is paid"];
  if (r?.status === 4) return ["Closed", `${r.settled} of ${r.roster_len} paid`];
  if (r?.status === 1) return ["No payday yet", "This month was cancelled"];
  return ["No payday yet", "Next payday"];
}
