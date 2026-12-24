// A salary proof end to end on testnet, with real proofs: one company, one
// worker paid; the worker opens their sealed terms from chain, writes a
// salary proof file, and `payday proof <file>` checks it from chain: Paid.
// A copy with the amount changed by 10 units must not match.
//
// The proof file holds a salary, so it is written to the git-ignored .runs/
// folder and deleted at the end; nothing is printed but the results.
// Usage: pnpm exec tsx scripts/salary-proof-testnet.ts
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Rpc, makeSalaryProof, openSealedTerms } from "@payday/core";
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
const dir = join(ROOT, ".runs");
const good = join(dir, "salary-proof-test.json");
const bad = join(dir, "salary-proof-test-changed.json");
const cli = (file: string) => {
  try {
    return { code: 0, out: execFileSync("pnpm", ["--silent", "payday", "proof", file], { cwd: ROOT, encoding: "utf8" }) };
  } catch (e) {
    const x = e as { status: number; stdout: string };
    return { code: x.status, out: x.stdout };
  }
};

let pass = false;
try {
  const co = await createCompany(ctx, "Salary Proof Test Co");
  const w = await newWorker(ctx);
  const h = await hire(ctx, co, w, 2_000_0000000n + BigInt(Math.floor(Math.random() * 1000)) * 10_000_000n, PERIOD);
  await openRun(ctx, co, PERIOD, BigInt(Math.floor(Date.now() / 1000) + 7 * 86400));
  await mintTestDollars(ctx, co.employer, h.v);
  await fundRun(ctx, co, PERIOD, [h]);
  log(`paid: ${link((await settle(ctx, co, PERIOD, h)).hash)}`);

  // Worker side: open the sealed terms from chain with the worker's viewing key.
  const { v, rA } = openSealedTerms(await co.vc.sealedTerms(h.id), w.keys.vk);
  mkdirSync(dir, { recursive: true });
  const fields = { network: dep.network.passphrase, factory: dep.contracts.factory, vault: co.vault, period: PERIOD, agreement_id: h.id, worker: w.address, rA };
  writeFileSync(good, makeSalaryProof({ ...fields, v }), { mode: 0o600 });
  writeFileSync(bad, makeSalaryProof({ ...fields, v: v + 10n }), { mode: 0o600 });

  const a = cli(good);
  const b = cli(bad);
  log(`payday proof (the worker's file): exit ${a.code}, ${a.out.split("\n")[0]!.replace(/paid [0-9.,]+ PTD/, "paid <amount> PTD")}`);
  log(`payday proof (amount changed by 10 units): exit ${b.code}, ${b.out.split("\n")[0]}`);
  pass = a.code === 0 && a.out.startsWith("Paid:") && b.code === 1 && b.out.startsWith("This proof does not match");
} finally {
  rmSync(good, { force: true });
  rmSync(bad, { force: true });
  await destroyProvers(provers);
}
log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
