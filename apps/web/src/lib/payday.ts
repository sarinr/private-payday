const HOUR = 3600;
const DAY = 24 * HOUR;
/** The contract refuses to prepare a payday more than 90 days ahead; one day is left for the approvals. */
const FURTHEST = 89 * DAY;
const at17 = (t: number) => Math.floor(t / DAY) * DAY + 17 * HOUR;

/**
 * A wallet employer's default payday, Unix seconds: the last day of the payroll's month at 17:00 UTC. When that
 * is past or less than an hour away, the next 17:00 UTC that is not.
 */
export function defaultPayday(period: number, now: number): number {
  const monthEnd = Date.UTC(Math.floor(period / 100), period % 100, 0, 17) / 1000;
  if (monthEnd < now + HOUR) return at17(now) >= now + HOUR ? at17(now) : at17(now) + DAY;
  return monthEnd <= now + FURTHEST ? monthEnd : at17(now + FURTHEST - DAY);
}
