// Run funding: total V = Σ v, and R = Σ r_a mod q.
import { addModQ } from "./curve.ts";

/** The `total` and `r_sum` that `fund_run` needs for these agreements. */
export function computeRunFunding(items: { v: bigint; rA: bigint }[]): { total: bigint; rSum: bigint } {
  let total = 0n;
  let rSum = 0n;
  for (const it of items) {
    total += it.v;
    rSum = addModQ(rSum, it.rA);
  }
  return { total, rSum };
}

/** The run total is public, so it can expose salaries in small teams: warn below 5 workers, confirm below 3. */
export function smallTeamWarning(n: number): "none" | "warn" | "confirm" {
  if (n < 3) return "confirm";
  if (n < 5) return "warn";
  return "none";
}
