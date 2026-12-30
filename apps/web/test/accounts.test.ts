// Two accounts in one tab: switching or disconnecting leaves nothing of the first one for the second.
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { t } from "./harness.ts";
import { getBook, moveWalletBook, newPageLoad, openCompany, setBook, updateBook } from "../src/lib/book.ts";
import { connectWallet, disconnectWallet, getConnection, useThisAccount } from "../src/lib/wallet.ts";
import { createKeys, heldKeys } from "../src/lib/wallet-keys.ts";
import "../src/lib/wallet-test.ts";

const A = Keypair.random();
const B = Keypair.random();
const TESTNET = "Test SDF Network ; September 2015";
const testWallet = { secret: A.secret(), network: TESTNET, signsMessages: true };
Object.assign(globalThis, { window: { __testWallet: testWallet } });

await t("a wallet payroll that was open before the update continues", async () => {
  await connectWallet();
  sessionStorage.setItem("payday.book.v2", JSON.stringify({ version: 2, mode: "wallet", task: "pay", factory: "F1", employer: { address: A.publicKey() }, workers: [], company: { name: "Old Co", vault: "V1", auditorId: 1 }, team: [] }));
  moveWalletBook();
  assert.equal(getBook()?.company?.name, "Old Co");
  assert.equal(sessionStorage.getItem("payday.book.v2"), null);
});
await t("each company of an account keeps its own payroll", () => {
  setBook({ ...getBook()!, factory: "F2", company: { name: "Second Co", vault: "V2", auditorId: 2 } });
  openCompany(A.publicKey(), "F1");
  // A step still running before the new page load writes into neither.
  updateBook((b) => (b.company!.name = "Late"));
  newPageLoad();
  assert.equal(getBook()?.company?.name, "Old Co");
  openCompany(A.publicKey(), "F2");
  newPageLoad();
  assert.equal(getBook()?.company?.name, "Second Co");
});
await t("salaries and blinding values are never written to the tab in plain text", () => {
  updateBook((b) => (b.team = [{ name: "Ann", worker: "W", agreementId: 1, v: "77700000000", rA: "abcdef" }]));
  const raw = [...Array(sessionStorage.length).keys()].map((i) => sessionStorage.getItem(sessionStorage.key(i)!)).join();
  assert.ok(raw.includes("Ann") && !raw.includes("77700000000") && !raw.includes("abcdef"));
});
await t("a late step of another account changes nothing", () => {
  setBook({ ...getBook()!, employer: { address: B.publicKey() }, company: { name: "B Co", vault: "V3", auditorId: 3 } });
  assert.equal(getBook()?.company?.name, "Second Co");
});
const kept = () => [...Array(sessionStorage.length).keys()].map((i) => sessionStorage.key(i)!).filter((k) => k.startsWith("payday.wbook"));
const TOKEN = "T";
const rpc = { view: async () => { throw new Error("not registered"); } } as never;

await t("the wallet moves to another account: the keys leave memory before anyone chooses", async () => {
  await createKeys(getConnection()!, TOKEN, rpc);
  assert.ok(heldKeys(A.publicKey(), TOKEN));
  window.__testWalletChange!({ secret: B.secret() });
  assert.equal(getConnection()?.status, "other");
  assert.equal(heldKeys(A.publicKey(), TOKEN), null);
});
await t("using the new account: no payroll and no keys of the old one, and its late steps change nothing", async () => {
  await useThisAccount();
  assert.equal(getConnection()?.address, B.publicKey());
  assert.equal(getBook(), null);
  assert.deepEqual(kept(), []);
  updateBook((b) => (b.period = 1));
  setBook({ version: 2, mode: "wallet", task: "pay", factory: "F1", employer: { address: A.publicKey() }, workers: [], team: [] });
  assert.equal(getBook(), null);
});
await t("a key message that is signed after its account left is not kept", async () => {
  const c = getConnection()!;
  const signing = createKeys(c, TOKEN, rpc);
  void disconnectWallet();
  await signing.catch(() => undefined);
  assert.equal(heldKeys(B.publicKey(), TOKEN), null);
});
await t("disconnecting clears the payroll from memory and from the tab at once", async () => {
  await connectWallet();
  setBook({ version: 2, mode: "wallet", task: "pay", factory: "F1", employer: { address: B.publicKey() }, workers: [], team: [] });
  assert.equal(kept().length, 2);
  void disconnectWallet();
  assert.equal(getConnection(), null);
  assert.equal(getBook(), null);
  assert.deepEqual(kept(), []);
});
