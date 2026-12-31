// Read from the contract, which keeps the months after RPC drops the events.
import { smallTeamWarning, type Agreement, type Item, type Run } from "@payday/core";

export interface MonthReader {
  nextPeriod(): Promise<number>;
  runOrNull(period: number): Promise<Run | null>;
  items(period: number): Promise<Item[]>;
}

export const prevPeriod = (p: number) => (p % 100 === 1 ? p - 89 : p - 1);

/** Oldest first, the last 36 at most. A read error is thrown. */
export async function openedMonths(vc: Pick<MonthReader, "nextPeriod" | "runOrNull">): Promise<Run[]> {
  const next = Number(await vc.nextPeriod());
  const runs: Run[] = [];
  for (let p = next ? prevPeriod(next) : 0; p && runs.length < 36; p = prevPeriod(p)) {
    const r = await vc.runOrNull(p);
    if (!r) break;
    runs.unshift(r);
  }
  return runs;
}

export async function paidMonths(vc: MonthReader, agreementId: number): Promise<number[]> {
  const runs = await openedMonths(vc);
  const paid = await Promise.all(runs.map(async (r) => (await vc.items(Number(r.period))).some((i) => i.agreement_id === agreementId && i.status === 1)));
  return runs.filter((_, i) => paid[i]).map((r) => Number(r.period));
}

/** Whether exactly one person joined or left since last month's payroll. Null when last month has none. */
export async function onePersonChange(vc: Pick<MonthReader, "runOrNull" | "items">, period: number, agreements: Agreement[]): Promise<"joined" | "left" | null> {
  const last = await vc.runOrNull(prevPeriod(period));
  if (!last || last.status === 1) return null;
  const before = new Set((await vc.items(prevPeriod(period))).map((i) => i.agreement_id));
  const now = new Set(agreements.filter((a) => a.status === 1 && a.start_period <= period && (!a.last_period || a.last_period >= period)).map((a) => a.id));
  const joined = [...now].filter((id) => !before.has(id)).length;
  const left = [...before].filter((id) => !now.has(id)).length;
  return joined + left !== 1 ? null : joined ? "joined" : "left";
}

/** What the public total gives away, or null. */
export function totalReveals(workers: number, change: "joined" | "left" | null): string | null {
  if (workers === 1) return "With one worker, the public total is their salary.";
  if (change) return `One person ${change} since last month: the change in the public total shows their salary.`;
  return smallTeamWarning(workers) === "none" ? null : "In a small team, the public total can reveal salaries.";
}
