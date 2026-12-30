// The months a vault opened and paid, read from the contract (which keeps them after RPC drops the events).
import type { Item, Run } from "@payday/core";

export interface MonthReader {
  nextPeriod(): Promise<number>;
  runOrNull(period: number): Promise<Run | null>;
  items(period: number): Promise<Item[]>;
}

export const prevPeriod = (p: number) => (p % 100 === 1 ? p - 89 : p - 1);

/** Every opened month, oldest first (the last 36 at most). A read error is thrown. */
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

/** The months in which the contract paid this agreement, oldest first. */
export async function paidMonths(vc: MonthReader, agreementId: number): Promise<number[]> {
  const runs = await openedMonths(vc);
  const paid = await Promise.all(runs.map(async (r) => (await vc.items(Number(r.period))).some((i) => i.agreement_id === agreementId && i.status === 1)));
  return runs.filter((_, i) => paid[i]).map((r) => Number(r.period));
}
