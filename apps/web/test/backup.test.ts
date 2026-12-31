// A backup file that is not exactly this page's changes nothing in storage.
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { t } from "./harness.ts";
import { NEW } from "../src/config.ts";
import { isEmployerData, isPayBackup, openBackup, type Joiner } from "../src/lib/backup.ts";
import type { Book } from "../src/lib/book.ts";
import { seal, toJson } from "../src/lib/keep.ts";
import { WalletKeys } from "../src/lib/keys.ts";
import { joinerBackup } from "../src/pages/Join.tsx";
import { payLabel } from "../src/pages/payroll/Worker.tsx";

const VAULT = "CC7WD4O3HI44SQBERPQTQB5THPBLACNAAQLI2JBYK3FMMLU7D5ZBXYZE";
const T = NEW.contracts.token;
const kp = Keypair.random();
const hex = "ab".repeat(32);
const open = { v: 5n, r: 7n };
const joiner: Joiner = { vault: VAULT, secret: kp.secret(), address: kp.publicKey(), root: hex, auditor: hex, joined: true };
const data = { state: { spendable: open, receiving: open, ledger: 9 }, rows: [{ hash: "h", kind: "received", other: VAULT, amount: 5n, ledger: 8, month: 202612 }] };
const file = (more: object = {}, payload: object = {}) => toJson({ kind: "payday-backup", version: 1, network: "Test SDF Network ; September 2015", account: kp.publicKey(), label: payLabel(T, kp.publicKey()), payload: { data, extra: { joiner }, ...payload }, ...more });
const without = <T extends object>(o: T, k: keyof T) => Object.fromEntries(Object.entries(o).filter(([x]) => x !== k));
const stored = () => JSON.stringify([localStorage, sessionStorage].map((s) => [...Array(s.length).keys()].map((i) => [s.key(i), s.getItem(s.key(i)!)])));

await t("a temporary account's backup from v0.3.0 loads", async () => {
  const b = await joinerBackup(file(), VAULT, T);
  assert.deepEqual(b, { j: joiner, label: payLabel(T, kp.publicKey()), data });
});
await t("a wrong label, a missing secret or an extra field: refused, and storage is unchanged", async () => {
  const before = stored();
  const bad: [string, string][] = [
    ["another label", file({ label: `employer:${VAULT}` })],
    ["a label of another storage key", file({ label: "../payday.book.v2" })],
    ["another account's label", file({ label: payLabel(T, Keypair.random().publicKey()) })],
    ["no secret", file({}, { extra: { joiner: without(joiner, "secret") } })],
    ["another account's secret", file({}, { extra: { joiner: { ...joiner, secret: Keypair.random().secret() } } })],
    ["an extra field in the account", file({}, { extra: { joiner: { ...joiner, more: 1 } } })],
    ["an extra field beside it", file({}, { extra: { joiner, more: 1 } })],
    ["an extra field in the balance", file({}, { data: { ...data, more: 1 } })],
    ["an extra field in the file", file({ more: 1 })],
    ["a wrong type", file({}, { data: { ...data, rows: [{ ...data.rows[0], amount: "5" }] } })],
    ["another payroll", file({}, { extra: { joiner: { ...joiner, vault: T } } })],
    ["not a backup", "[]"],
  ];
  for (const [what, raw] of bad) await assert.rejects(joinerBackup(raw, VAULT, T), { constructor: (await openBackup("x", null).catch((e) => e)).constructor }, what);
  assert.equal(stored(), before);
});

const emp = Keypair.random();
const fee = Keypair.random();
const book: Book = {
  version: 2, mode: "temp", task: "pay", factory: NEW.contracts.factory, employer: { address: emp.publicKey(), secret: emp.secret() }, fee: { address: fee.publicKey(), secret: fee.secret() },
  workers: [{ address: kp.publicKey(), secret: kp.secret(), root: hex, auditor: hex, joined: true }],
  team: [{ name: "Worker 1", worker: kp.publicKey(), agreementId: 1, v: "25000000000", rA: hex }],
  company: { name: "Co", vault: VAULT, vaultRoot: hex, auditorSecret: hex, auditorId: 3, createdTx: "h" }, period: 202612, payBy: 1, months: [202612], funding: { source: "stellar" }, invite: hex, autoPrepare: 202612,
  plan: { ids: [1], data: ["AAAA"], deltas: [hex], signed: { hash: "h", until: 1, period: 202612 } }, vaultKept: "{}", demo: { done: true, month: 202612 },
};
await t("a temporary payroll's backup is taken whole, with its keys, or not at all", () => {
  const ok = (b: object) => isEmployerData({ book: b }, VAULT, false);
  assert.ok(ok(book));
  assert.ok(ok({ ...book, offline: true, employer: { address: emp.publicKey() }, company: without(book.company!, "vaultRoot") }));
  assert.ok(!ok({ ...book, employer: { address: emp.publicKey() } }));
  assert.ok(!ok({ ...book, workers: [without(book.workers[0]!, "secret")] }));
  assert.ok(!ok({ ...book, company: { ...book.company!, vault: T } }));
  assert.ok(!ok({ ...book, more: 1 }));
  assert.ok(!ok({ ...book, team: [{ ...book.team[0], isAdmin: true }] }));
  assert.ok(!isEmployerData({ book, more: 1 }, VAULT, false));
  assert.ok(!isEmployerData({ book }, VAULT, true));
});
await t("a wallet's backup holds the team and the vault's state, with or without what waits in the vault", async () => {
  const team = [{ name: "Ann", invite: hex, worker: kp.publicKey(), agreementId: 1, v: "5", rA: hex }];
  const saved = { state: open, ledger: 9 };
  for (const vault of [null, { saved: null }, { saved, afterPlan: open }, { saved: { ...saved, receiving: open } }]) assert.ok(isEmployerData({ team, vault }, VAULT, true));
  assert.ok(!isEmployerData({ team, vault: { saved, key: 1n } }, VAULT, true));
  const keys = await WalletKeys.from(new Uint8Array(64).fill(4), T);
  const raw = file({ payload: undefined, sealed: await seal(keys, `backup:${kp.publicKey()}`, { data }) });
  assert.ok(isPayBackup((await openBackup(raw, kp.publicKey(), keys)).data));
  await assert.rejects(openBackup(file(), kp.publicKey(), keys), /not encrypted/);
  await assert.rejects(openBackup(raw, emp.publicKey(), keys), /another account/);
});
