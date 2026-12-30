// The employer's next step and counts, and a worker's status, from chain data.
import assert from "node:assert/strict";
import { t } from "./harness.ts";
import { memberState, nextStep, paydayLine, stepOf, teamCounts } from "../src/lib/steps.ts";
import type { Book } from "../src/lib/book.ts";
import type { ChainState } from "../src/lib/chain-state.ts";

const book = (team: Partial<Book["team"][number]>[], more: Partial<Book> = {}): Book => ({ version: 2, mode: "wallet", task: "pay", factory: "F", employer: { address: "G" }, workers: [], company: { name: "Co", vault: "C", auditorId: 1 }, period: 202701, team: team.map((m) => ({ name: "", ...m })), ...more });
const chain = (status: Record<number, number>, more: object = {}) => ({ agreements: Object.fromEntries(Object.entries(status).map(([id, s]) => [id, { status: s }])), run: null, items: [], plan: null, joins: {}, nextPeriod: 202701, opened: false, ...more }) as unknown as ChainState;
const say = (b: Book, c: ChainState, now = 100) => nextStep(b, c, "January 2027", now).text;
const signed = [{ worker: "W", agreementId: 1 }];

await t("the main button follows the payroll", () => {
  assert.equal(say(book([]), chain({})), "Add a worker");
  assert.equal(say(book([{ invite: "aa" }]), chain({})), "Add a worker");
  assert.equal(say(book([{ invite: "aa" }]), chain({}, { joins: { aa: ["W"] } })), "Confirm who joined");
  assert.equal(say(book([{ worker: "W" }]), chain({})), "Send the offer");
  assert.equal(say(book(signed), chain({ 1: 0 })), "Open the team");
  assert.equal(say(book(signed), chain({ 1: 1 }, { opened: true })), "Continue to January 2027");
  assert.equal(say(book(signed), chain({ 1: 1 })), "Lock January 2027's pay");
  const run = { status: 2, pay_by: 200n, settled: 0 };
  assert.equal(say(book(signed), chain({ 1: 1 }, { run })), "Prepare payday");
  assert.equal(say(book(signed), chain({ 1: 1 }, { run }), 300), "Pay now");
  assert.equal(say(book(signed), chain({ 1: 1 }, { run, plan: { armed_at: 0n } })), "Finish payday");
  assert.equal(say(book(signed), chain({ 1: 1 }, { run, plan: { armed_at: 5n } })), "Open payday");
  assert.equal(say(book(signed), chain({ 1: 1 }, { run, plan: { armed_at: 5n } }), 300), "Pay now");
  assert.equal(say(book(signed), chain({ 1: 1 }, { run: { ...run, status: 3 } })), "Open the payments");
});
await t("team counts", () => {
  const b = book([{ invite: "aa" }, { invite: "bb" }, { worker: "W" }, { worker: "X", agreementId: 1 }, { worker: "Y", agreementId: 2 }, { worker: "Z", agreementId: 3 }]);
  const c = chain({ 1: 0, 2: 1, 3: 2 }, { joins: { bb: ["Q"] } });
  assert.deepEqual(teamCounts(b, c), { invited: 1, joined: 2, offered: 1, signed: 1, declined: 1 });
  assert.equal(memberState(b.team[3]!, null), "offered");
});
await t("a cancelled month is opened again; a closed month never says everyone was paid", () => {
  const b = book(signed);
  const at = (status: number, settled = 2) => chain({ 1: 1 }, { run: { status, pay_by: 200n, settled, roster_len: 3 } });
  const note = (c: ChainState) => nextStep(b, c, "January 2027", 300).note;
  assert.equal(stepOf(b, at(1)), 1);
  assert.match(note(at(1)), /was cancelled/);
  assert.deepEqual(paydayLine({ status: 1, settled: 0, roster_len: 3 }), ["No payday yet", "This month was cancelled"]);
  assert.equal(stepOf(b, at(3, 3)), 3);
  assert.equal(note(at(3, 3)), "Everyone is paid for January 2027.");
  assert.deepEqual(paydayLine({ status: 3, settled: 3, roster_len: 3 }), ["Paid", "Everyone is paid"]);
  assert.equal(stepOf(b, at(4)), 3);
  assert.equal(note(at(4)), "2 of 3 were paid for January 2027.");
  assert.deepEqual(paydayLine({ status: 4, settled: 2, roster_len: 3 }), ["Closed", "2 of 3 paid"]);
  assert.deepEqual(paydayLine(null), ["No payday yet", "Next payday"]);
});
