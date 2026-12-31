import assert from "node:assert/strict";
import { t } from "./harness.ts";
import { defaultPayday } from "../src/lib/payday.ts";

const at = (s: string) => Date.parse(s) / 1000;
const due = (period: number, now: string) => new Date(defaultPayday(period, at(now)) * 1000).toISOString();

await t("the default payday is the last day of the month at 17:00 UTC", () => {
  assert.equal(due(202612, "2026-12-05T10:00:00Z"), "2026-12-31T17:00:00.000Z");
  assert.equal(due(202702, "2027-02-01T00:00:00Z"), "2027-02-28T17:00:00.000Z");
  assert.equal(due(202612, "2026-12-31T16:00:00Z"), "2026-12-31T17:00:00.000Z");
});
await t("on the last day, less than an hour before 17:00 UTC or after it, it is the next day", () => {
  assert.equal(due(202612, "2026-12-31T16:00:01Z"), "2027-01-01T17:00:00.000Z");
  assert.equal(due(202612, "2026-12-31T17:00:00Z"), "2027-01-01T17:00:00.000Z");
  assert.equal(due(202612, "2026-12-31T23:59:59Z"), "2027-01-01T17:00:00.000Z");
});
await t("a month opened after it ended gets the next 17:00 UTC", () => {
  assert.equal(due(202612, "2027-01-10T09:00:00Z"), "2027-01-10T17:00:00.000Z");
  assert.equal(due(202612, "2027-01-10T16:30:00Z"), "2027-01-11T17:00:00.000Z");
});
await t("at any time the contract accepts it: in the future, and at most 90 days ahead", () => {
  for (const period of [202611, 202612, 202701, 202706]) {
    for (let now = at("2026-12-01T00:00:00Z"); now < at("2027-01-05T00:00:00Z"); now += 1777) {
      const d = defaultPayday(period, now);
      assert.ok(d >= now + 3600 && d <= now + 89 * 86400, `${period} at ${now}`);
    }
  }
});
