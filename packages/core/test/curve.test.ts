import { check } from "./harness.ts";
import { Q, R_MOD, addModQ, checkFunding, checkMatch, commit, subModQ, sumPoints } from "../src/curve.ts";
import { computeRunFunding, smallTeamWarning } from "../src/funding.ts";

const v = 1234_5678900n;
const rA = R_MOD - 5n;
const rT = 7n; // r_t < r_a: delta wraps modulo q
const cA = commit(v, rA);
const delta = subModQ(rT, rA);
check("delta is reduced modulo q", delta === Q - (R_MOD - 12n));
check("exact payment matches", checkMatch(cA, commit(v, rT), delta));
check("one unit more does not match", !checkMatch(cA, commit(v + 1n, rT), delta));
check("one unit less does not match", !checkMatch(cA, commit(v - 1n, rT), delta));
check("delta modulo r_mod does not match", !checkMatch(cA, commit(v, rT), (((rT - rA) % R_MOD) + R_MOD) % R_MOD));
check("delta >= q is rejected", !checkMatch(cA, commit(v, rT), delta + Q));
check("delta = 0 works when r_t = r_a", checkMatch(cA, commit(v, rA), 0n));

const items = [
  { v: 10_0000000n, rA: Q - 1n - R_MOD + 3n },
  { v: 20_0000000n, rA: R_MOD - 1n },
  { v: 30_0000000n, rA: 42n },
];
const f = computeRunFunding(items);
const cSum = sumPoints(items.map((i) => commit(i.v, i.rA)))!;
check("funding total is the sum", f.total === 60_0000000n);
check("r_sum wraps modulo q", f.rSum === items.reduce((s, i) => addModQ(s, i.rA), 0n) && f.rSum < Q);
check("funding opens the commitment sum", checkFunding(cSum, f.total, f.rSum));
check("wrong total does not open", !checkFunding(cSum, f.total - 10n, f.rSum));
check("small-team warnings", smallTeamWarning(2) === "confirm" && smallTeamWarning(4) === "warn" && smallTeamWarning(5) === "none");

import { formatAmount } from "../src/verify.ts";
const PTD = { symbol: "PTD", decimals: 7 };
check("formatAmount: whole units with separators and unit", formatAmount(216_200_000_000n, PTD) === "21,620 PTD");
check("formatAmount: keeps significant decimals", formatAmount(12_345_6789000n, PTD) === "12,345.6789 PTD");
check("formatAmount: zero", formatAmount(0n, PTD) === "0 PTD");
check("formatAmount: no symbol", formatAmount(10_0000000n, { symbol: "", decimals: 7 }) === "10");
