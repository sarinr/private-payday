// The invited company's token and unit, and the months a worker can prove.
import assert from "node:assert/strict";
import type { Item, Run } from "@payday/core";
import { t } from "./harness.ts";
import { NEW, NEW_CIRCLE } from "../src/config.ts";
import { depOf, joinVault, unit } from "../src/lib/engine.ts";
import { openedMonths, paidMonths, type MonthReader } from "../src/lib/months.ts";

await t("a Circle USDC company uses its own token and unit, with no payroll open in the tab", () => {
  const d = depOf(NEW_CIRCLE.contracts.factory);
  assert.equal(d.contracts.token, NEW_CIRCLE.contracts.token);
  assert.equal(unit(d), "USDC");
  assert.equal(unit(depOf(NEW.contracts.factory)), "PTD");
});
await t("joining a Circle company looks for the worker's account on the Circle token", async () => {
  const read: string[] = [];
  const rpc = { view: async (id: string, fn: string) => { read.push(`${fn}:${id}`); throw new Error("stop"); } };
  await joinVault(rpc as never, { address: "GDMCWGVKITOZMILNRUL6UXQQK3H2ITCLXIG2GFLOUZPZTTQZ3U75Q77V", signer: {} as never, label: "you" }, {} as never, 1n, "C", new Uint8Array(32), NEW_CIRCLE.contracts.factory).catch(() => undefined);
  assert.equal(read[0], `confidential_balance:${NEW_CIRCLE.contracts.token}`);
});

const vault = (next: number, months: Record<number, Partial<Item>[]>): MonthReader => ({
  nextPeriod: async () => next,
  runOrNull: async (p) => (months[p] ? ({ period: p } as Run) : null),
  items: async (p) => months[p] as Item[],
});
await t("opened months are listed across a year's end", async () => {
  assert.deepEqual((await openedMonths(vault(202702, { 202611: [], 202612: [], 202701: [] }))).map((r) => r.period), [202611, 202612, 202701]);
  assert.deepEqual(await openedMonths(vault(0, {})), []);
});
await t("only months the contract paid this agreement can be proved", async () => {
  const v = vault(202703, { 202612: [{ agreement_id: 1, status: 1 }], 202701: [{ agreement_id: 1, status: 1 }, { agreement_id: 2, status: 1 }], 202702: [{ agreement_id: 1, status: 0 }] });
  assert.deepEqual(await paidMonths(v, 1), [202612, 202701]);
  assert.deepEqual(await paidMonths(v, 2), [202701]);
});
await t("a read error is an error, not an empty list", () => assert.rejects(openedMonths({ nextPeriod: async () => 202701, runOrNull: async () => { throw new Error("503"); } })));
