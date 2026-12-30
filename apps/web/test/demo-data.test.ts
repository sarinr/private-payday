// "Start another demo" clears only a finished demo's own data from this tab.
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { t } from "./harness.ts";
import type { Book } from "../src/lib/book.ts";
import { demoFinished } from "../src/lib/demo-data.ts";
import { demoKeys } from "../src/lib/demo-data.ts";

const worker = Keypair.random().publicKey();
const visitor = Keypair.random();
const book = (more: Partial<Book>): Book => ({ version: 2, mode: "temp", task: "pay", factory: "F", employer: { address: "E" }, workers: [{ address: worker, root: "", auditor: "", joined: true }], team: [], company: { name: "Demo", vault: "CDEMO", auditorId: 1 }, period: 202701, ...more });

await t("a demo is finished when its company has paid, or its current month is over", () => {
  assert.equal(demoFinished(null), false);
  assert.equal(demoFinished(book({})), false);
  assert.equal(demoFinished(book({ demo: {} })), false);
  assert.equal(demoFinished(book({ demo: { done: true, month: 202701 } })), true);
  // The next month was started: running again.
  assert.equal(demoFinished(book({ demo: { done: true, month: 202612 } })), false);
  assert.equal(demoFinished(book({ task: "paid", demo: { done: true } })), true);
});
await t("only the demo's own entries are cleared, never a wallet's or an invited worker's", () => {
  const all = ["payday.book.v2", `payday.keep.v1.pay:T:${worker}`, `payday.keep.v1.pay:T:${visitor.publicKey()}`, "payday.keep.v1.employer:CDEMO", "payday.visitor.v1", "payday.view.v1", "payday.keep.v1.pay:T:GINVITED", "payday.joiner.v1", "payday.wbook.v1.GWALLET.F", "payday.wbook.v1.open.GWALLET", "payday.guest.v1"];
  assert.deepEqual(all.filter((k) => demoKeys(book({}), visitor.secret(), all).includes(k)), all.slice(1, 6));
});
