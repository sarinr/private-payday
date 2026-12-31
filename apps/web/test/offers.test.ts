import assert from "node:assert/strict";
import { t } from "./harness.ts";
import { currentOffer, planBlocked } from "../src/lib/engine.ts";
import { canOfferAgain, memberState, offerAgain, stepOf } from "../src/lib/steps.ts";
import type { Book } from "../src/lib/book.ts";
import type { ChainState } from "../src/lib/chain-state.ts";

await t("the open or signed offer comes before a declined one; a declined one is still shown", () => {
  assert.equal(currentOffer([{ status: 2, id: 1 }, { status: 0, id: 2 }])?.id, 2);
  assert.equal(currentOffer([{ status: 1, id: 1 }, { status: 2, id: 2 }])?.id, 1);
  assert.equal(currentOffer([{ status: 2, id: 1 }, { status: 2, id: 2 }])?.id, 2);
  assert.equal(currentOffer([{ status: 3 }, { status: 4 }]), null);
});

const book = (team: Partial<Book["team"][number]>[], more: Partial<Book> = {}): Book => ({
  version: 2, mode: "wallet", task: "pay", factory: "F", employer: { address: "G" }, workers: [],
  company: { name: "Co", vault: "C", auditorId: 1 }, period: 202612, team: team.map((m) => ({ name: "", ...m })), ...more,
});
const chain = (status: Record<number, number>, more: Partial<ChainState> = {}): ChainState => ({
  agreements: Object.fromEntries(Object.entries(status).map(([id, s]) => [id, { id: Number(id), status: s, worker: "W" }])) as unknown as ChainState["agreements"],
  run: null, items: [], plan: null, commitment: null, joins: {}, surplus: 0n, nextPeriod: 202612, opened: false, at: 0, ...more,
});
const run = (status: number) => ({ status }) as unknown as ChainState["run"];

await t("the step follows the chain: team, money, payday, paid", () => {
  const b = book([{ worker: "W", agreementId: 1 }]);
  assert.equal(stepOf(b, null), 0);
  assert.equal(stepOf(book([]), chain({})), 0);
  assert.equal(stepOf(b, chain({ 1: 0 })), 0);
  assert.equal(stepOf(b, chain({ 1: 1 })), 1);
  assert.equal(stepOf(b, chain({ 1: 1 }, { run: run(0) })), 1);
  assert.equal(stepOf(b, chain({ 1: 1 }, { run: run(2) })), 2);
  assert.equal(stepOf(b, chain({ 1: 1 }, { run: run(3) })), 3);
});
await t("a declined offer does not hold the month; an unanswered one does", () => {
  const b = book([{ worker: "A", agreementId: 1 }, { worker: "B", agreementId: 2 }]);
  assert.equal(stepOf(b, chain({ 1: 1, 2: 2 })), 1);
  assert.equal(stepOf(b, chain({ 1: 1, 2: 0 })), 0);
});
await t("a later month starts on Team until the employer continues", () => {
  const c = chain({ 1: 1 }, { opened: true, nextPeriod: 202701 });
  assert.equal(stepOf(book([{ worker: "A", agreementId: 1 }], { period: 202701 }), c), 0);
  assert.equal(stepOf(book([{ worker: "A", agreementId: 1 }], { period: 202701, teamReady: 202701 }), c), 1);
});
await t("a month with someone already paid can't use a prepared payday", () => {
  assert.equal(planBlocked({ settled: 0, reclaimed: 0 }, [{ status: 0 }]), null);
  assert.ok(planBlocked({ settled: 1, reclaimed: 0 }, [{ status: 0 }]));
  assert.ok(planBlocked({ settled: 0, reclaimed: 0 }, [{ status: 2 }]));
});
await t("Offer again: a declined row takes a new offer, and the declined agreement stays out of it", () => {
  const b = book([{ name: "Ann", invite: "aa", worker: "A", agreementId: 1, v: "5", rA: "05" }, { worker: "B", agreementId: 2 }], { teamReady: 202612 });
  const c = chain({ 1: 2, 2: 1 });
  assert.equal(stepOf(b, c), 1);
  assert.ok(canOfferAgain(b.team[0]!, c) && !canOfferAgain(b.team[1]!, c));
  offerAgain(b, 0);
  assert.deepEqual(b.team[0], { name: "Ann", invite: "aa", worker: "A" });
  assert.equal(memberState(b.team[0]!, c), "joined");
  assert.equal(stepOf(b, c), 0);
  const later = chain({ 1: 2, 2: 1 }, { opened: true });
  assert.equal(stepOf({ ...b, teamReady: undefined }, later), 0);
});
await t("Offer again is not there once the month is open", () => {
  const b = book([{ worker: "A", agreementId: 1 }]);
  for (const s of [0, 2, 3, 4]) assert.ok(!canOfferAgain(b.team[0]!, chain({ 1: 2 }, { run: run(s) })));
  assert.ok(canOfferAgain(b.team[0]!, chain({ 1: 2 }, { run: run(1) })));
});
