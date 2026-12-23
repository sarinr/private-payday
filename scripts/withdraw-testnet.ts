// A worker withdraws their pay on testnet, with real proofs: one company,
// one worker paid 2,500 PTD, then a partial withdrawal of 1,000 PTD (with a
// merge first) and a withdrawal of the remaining 1,500 PTD. Checks the
// worker's public PTD balance after each step.
//
// Writes deployments/testnet-demo.withdraw.json. The withdrawn amounts are
// public on chain by design; no other amount or key is printed.
// Usage: pnpm run withdraw:testnet
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Rpc, withdrawToSelf, withdrawableBalance } from "@payday/core";
import { destroyProvers, nodeProvers } from "@payday/core/node";
import { createCompany, fundRun, hire, mintTestDollars, newWorker, openRun, settle, type Ctx } from "@payday/cli/payroll";
import { NETWORK, ROOT, link, loadDeployment } from "./lib/net.ts";

const started = Date.now();
const log = (s: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(3)}s] ${s}`);
const dep = loadDeployment();
const rpc = await new Rpc(NETWORK.rpc).init();
const provers = nodeProvers();
const ctx: Ctx = { rpc, dep, provers, friendbot: NETWORK.friendbot, explorer: NETWORK.explorer, log };
const PERIOD = 202612;
const SALARY = 2_500_0000000n;
const PART = 1_000_0000000n;
const publicBalance = async (a: string) => BigInt(String(await rpc.view(dep.contracts.underlying, "balance", [new (await import("@stellar/stellar-sdk")).Address(a).toScVal()])));

const co = await createCompany(ctx, "Withdraw Test Co");
const w = await newWorker(ctx);
const h = await hire(ctx, co, w, SALARY, PERIOD);
await openRun(ctx, co, PERIOD, BigInt(Math.floor(Date.now() / 1000) + 7 * 86400));
await mintTestDollars(ctx, co.employer, h.v);
await fundRun(ctx, co, PERIOD, [h]);
const pay = await settle(ctx, co, PERIOD, h);
log(`paid: ${link(pay.hash)}`);

const before = await publicBalance(w.address);
const bal0 = await withdrawableBalance(rpc, dep.contracts.token, w.address, w.keys);
log(`confidential balance read from events and checked against chain: ${bal0.total === SALARY ? "equals the salary" : "MISMATCH"}`);

const part = await withdrawToSelf(rpc, provers.withdraw!, { token: dep.contracts.token, auditors: dep.contracts.auditors, account: w.address, signer: w.signer, keys: w.keys, amount: PART, onStep: (s) => log(`partial: ${s}`) });
const afterPart = await publicBalance(w.address);
log(`partial withdrawal: ${link(part.withdrawTx)} (merge ${part.mergeTx ? link(part.mergeTx) : "not needed"})`);

const rest = await withdrawToSelf(rpc, provers.withdraw!, { token: dep.contracts.token, auditors: dep.contracts.auditors, account: w.address, signer: w.signer, keys: w.keys, amount: SALARY - PART, onStep: (s) => log(`rest: ${s}`) });
const afterAll = await publicBalance(w.address);
const bal1 = await withdrawableBalance(rpc, dep.contracts.token, w.address, w.keys);
log(`full withdrawal: ${link(rest.withdrawTx)}`);

const pass = afterPart - before === PART && afterAll - before === SALARY && bal1.total === 0n && part.mergeTx !== undefined && rest.mergeTx === undefined;
const out = {
  network: "testnet",
  date: new Date().toISOString(),
  vault: co.vault,
  worker: w.address,
  pass,
  public_balance_increase_units: { after_partial: (afterPart - before).toString(), after_full: (afterAll - before).toString() },
  transactions: { settle: link(pay.hash), merge: part.mergeTx ? link(part.mergeTx) : null, withdraw_partial: link(part.withdrawTx), withdraw_rest: link(rest.withdrawTx) },
};
writeFileSync(join(ROOT, "deployments/testnet-demo.withdraw.json"), JSON.stringify(out, null, 2) + "\n");
log(`${pass ? "PASS" : "FAIL"}: public balance +${(afterPart - before) / 10_000_000n} then +${(afterAll - before) / 10_000_000n} PTD; confidential balance left ${bal1.total}`);
await destroyProvers(provers);
process.exit(pass ? 0 : 1);
