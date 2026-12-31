// A stranger's transfer to a vault, long before the monthly payday.
import assert from "node:assert/strict";
import { BalanceUnknown, confidentialAccount, type Opening, type Rpc } from "@payday/core";
import { t } from "./harness.ts";
import { Chain, VAULT } from "../../../packages/core/test/vault-chain.ts";
import { NEW } from "../src/config.ts";
import { newPageLoad, setBook } from "../src/lib/book.ts";
import { VaultNotRead, VaultUnreadable, adoptVault, checkVault, refreshVault, setVaultKeeper, vaultReads, type EmployerKeys, type VaultKept } from "../src/lib/engine.ts";
import { explain } from "../src/lib/errors.ts";
import { lookAtVault } from "../src/lib/vault-watch.ts";
import { connectWallet } from "../src/lib/wallet.ts";

vaultReads.pauseMs = 1;
const T = "CAFTMQXR6NSSK4J5Y744M5JURXCSLD7PQCNMC2F7OABUDYKLYOYU4PQW";
const me = (await connectWallet()).address;
let kept: VaultKept;
let chain: Chain;
const keysOf = (c: Chain): EmployerKeys => ({ vault: async () => c.keys, companyAuditor: async () => 1n });
/** Any transaction would throw: the fake RPC has no `send`. */
const visit = () => refreshVault(tokenAsNew(chain.rpc), VAULT, chain.keys, T);
const month = () => { chain.ledger += 500_000; chain.oldest = chain.ledger - 120_000; };
/** The page reads the deployment's token; the fake chain has its own. */
function tokenAsNew(r: Rpc): Rpc {
  const get = r.server.getEvents.bind(r.server);
  const own = NEW.contracts.token;
  return { ...r, view: r.view, server: { ...r.server, getEvents: async (q: { filters: { contractIds: string[] }[] }) => {
    const res = (await get(q as never)) as unknown as { events: { contractId: string }[] };
    return { ...res, events: res.events.map((e) => ({ ...e, contractId: q.filters[0]!.contractIds[0] === own ? own : e.contractId })) };
  } } } as unknown as Rpc;
}
const check = (r: Rpc = tokenAsNew(chain.rpc)) => checkVault(r, keysOf(chain));
const start = () => {
  chain = new Chain();
  kept = { saved: null };
  setVaultKeeper({ get: async () => structuredClone(kept), put: async (_v, k) => void (kept = structuredClone(k)) });
};
newPageLoad();
setBook({ version: 2, mode: "wallet", task: "pay", factory: NEW.contracts.factory, employer: { address: me }, workers: [], team: [], company: { name: "Co", vault: VAULT, auditorId: 1 } });
const same = (a: Opening, b: Opening) => assert.deepEqual(a, b);

await t("a transfer seen on an earlier visit: the month can be locked and paid after RPC dropped it", async () => {
  start();
  chain.sendIn(3n);
  assert.equal(await visit(), true);
  month();
  await check();
  chain.fund(500n);
  assert.equal(await visit(), true);
  same(kept.saved!.state, chain.spendable);
  const end = chain.pay(kept.saved!.state, 500n);
  kept.afterPlan = end;
  month();
  await check();
  assert.equal(kept.saved!.state.v, 3n);
});
await t("a transfer never seen: it stops before anything is locked, and says why", async () => {
  start();
  chain.sendIn(3n);
  month();
  const e = await check().catch((x) => x);
  assert.ok(e instanceof VaultUnreadable && e.sent);
  const p = explain(e);
  assert.match(p.message, /Somebody sent money to this company's vault, and this browser can't read it\. Nothing was locked\./);
  assert.match(p.next!, /employer backup/);
  assert.equal(p.sent, "no");
});
await t("a vault whose own balance can't be opened stops too, without blaming a stranger", async () => {
  start();
  chain.fund(500n);
  month();
  const p = explain(await check().catch((x) => x));
  assert.match(p.message, /can't open the balance .* Nothing was locked\./);
  assert.doesNotMatch(p.message, /Somebody/);
});
await t("a read error is said to be one, and an answer that comes a moment later is taken", async () => {
  start();
  chain.sendIn(3n);
  const down = { ...tokenAsNew(chain.rpc), view: async () => { throw new Error("HTTP 500"); } } as unknown as Rpc;
  const e = await check(down).catch((x) => x);
  assert.ok(e instanceof VaultNotRead);
  assert.match(explain(e).message, /did not answer.*Nothing was locked/);
  // The balance is a ledger ahead of the events at first.
  const real = tokenAsNew(chain.rpc);
  let n = 0;
  await check({ ...real, server: { ...real.server, getEvents: async (q: never) => (++n === 1 ? { events: [], latestLedger: 1 } : real.server.getEvents(q)) } } as unknown as Rpc);
});
await t("a slow read never undoes a newer one, or the state kept for a prepared payday", async () => {
  start();
  chain.fund(500n);
  const early = tokenAsNew(chain.rpc);
  const [acct, win, evs] = [await confidentialAccount(early, T, VAULT), { oldestLedger: 1, latestLedger: chain.ledger }, await early.server.getEvents({ filters: [{ contractIds: [T] }] } as never)];
  let go!: () => void;
  const gate = new Promise<void>((r) => (go = r));
  const view = await early.view(T, "confidential_balance");
  assert.ok(acct);
  const slow = refreshVault({ view: async () => view, server: { getHealth: async () => win, getEvents: async () => (await gate, evs) } } as unknown as Rpc, VAULT, chain.keys, T);
  chain.sendIn(3n);
  assert.equal(await visit(), true);
  const newer = structuredClone(kept.saved);
  kept.afterPlan = { v: 9n, r: 9n };
  go();
  await slow;
  assert.deepEqual(kept, { saved: newer, afterPlan: { v: 9n, r: 9n } });
});
await t("a read that can't open what waits in the vault keeps the older state that could", async () => {
  start();
  chain.sendIn(3n);
  await visit();
  const before = structuredClone(kept);
  chain.ledger += 10;
  chain.sendIn(4n);
  month();
  assert.equal(await visit(), false);
  assert.deepEqual(kept, before);
});
await t("the background look reads once per visit, and again when the balance changes", async () => {
  start();
  const seen = { tries: 0 };
  const look = () => lookAtVault(tokenAsNew(chain.rpc), VAULT, chain.keys, T, seen);
  chain.sendIn(3n);
  await look();
  const n = chain.asked;
  assert.ok(n > 0);
  await look();
  assert.equal(chain.asked, n);
  chain.sendIn(4n);
  await look();
  assert.ok(chain.asked > n);
  assert.equal(kept.saved!.receiving!.v, 7n);
});
await t("a backup is taken when it opens the vault; one that does not leaves this browser's state", async () => {
  start();
  chain.sendIn(3n);
  await visit();
  const backup = structuredClone(kept);
  month();
  kept = { saved: null };
  await assert.rejects(check(), VaultUnreadable);
  assert.equal(await adoptVault(tokenAsNew(chain.rpc), VAULT, chain.keys, T, backup), true);
  await check();
  const mine = structuredClone(kept);
  chain.sendIn(4n);
  await visit();
  const now = structuredClone(kept);
  month();
  assert.equal(await adoptVault(tokenAsNew(chain.rpc), VAULT, chain.keys, T, mine), false);
  assert.deepEqual(kept, now);
  await assert.rejects(adoptVault({ ...chain.rpc, view: async () => { throw new Error("HTTP 500"); } } as unknown as Rpc, VAULT, chain.keys, T, mine), (e) => !(e instanceof BalanceUnknown));
});
setVaultKeeper(null);
