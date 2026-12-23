// Smoke test against deployments/<profile>.json, with real proofs and real
// sealed terms: create_company → worker registers → offer → worker opens the
// sealed terms from chain, checks them, accepts → open_run → fund_run →
// settle → payday verify (from RPC) must say VERIFIED.
//
// Writes deployments/<profile>.smoke.json. Prints no salary or secret.
// Usage: pnpm run smoke:testnet
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Rpc, verifyRun } from "@payday/core";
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
const steps: Record<string, string> = {};

const co = await createCompany(ctx, "Smoke Test Co");
steps.create_company = link(co.createdTx);
log(`create_company: ${steps.create_company}`);
const w = await newWorker(ctx);
steps.worker_register = link(w.registerTx);
const h = await hire(ctx, co, w, 2_500_0000000n, PERIOD);
steps.offer_agreement = link(h.offerTx);
steps.accept_agreement = link(h.acceptTx);
log(`offer and accept (worker checked the sealed terms): ${steps.accept_agreement}`);
steps.open_run = link((await openRun(ctx, co, PERIOD, BigInt(Math.floor(Date.now() / 1000) + 7 * 86400))).hash);
await mintTestDollars(ctx, co.employer, h.v);
steps.fund_run = link((await fundRun(ctx, co, PERIOD, [h])).hash);
const s = await settle(ctx, co, PERIOD, h);
steps.settle = link(s.hash);
log(`settle: ${steps.settle}`);
const m = await rpc.coreMetrics(s.hash);

const report = await verifyRun(rpc, dep, co.vault, PERIOD);
log(`payday verify: ${report.label}`);
for (const c of report.checks) log(`  ${c.id}. ${c.status.padEnd(11)} ${c.name}: ${c.detail}`);
writeFileSync(
  join(ROOT, "deployments/testnet-demo.smoke.json"),
  JSON.stringify({ at: new Date().toISOString(), vault: co.vault, period: PERIOD, steps, settle_cpu: m.metrics.cpu_insn, settle_mem: m.metrics.mem_byte, calls: m.calls, verify: report.label }, null, 2) + "\n",
);
await destroyProvers(provers);
process.exit(report.result === "VERIFIED" ? 0 : 1);
