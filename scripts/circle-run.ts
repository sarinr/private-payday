// Two months of payroll in Circle testnet USDC, with real proofs, on the
// testnet-circle deployment:
//   202612: three workers, all paid.
//   Then worker 1 ends their own agreement with 202612 as the last month, and
//   a new worker is hired from 202701.
//   202701: the contract builds the roster (it must leave out worker 1 and
//   include the new worker); fund and pay.
//   Worker 2 withdraws 1 USDC to their own account (a USDC trustline first).
// Both runs are saved to deployments/runs and verified.
//
// Needs the employer from scripts/circle-employer.ts, funded at
// https://faucet.circle.com with 20 USDC. The two months use 18.75 USDC.
// Salaries are never printed; the totals are public on chain by design.
// Usage: pnpm exec tsx scripts/circle-run.ts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Contract } from "@stellar/stellar-sdk";
import { Rpc, fetchRunEvents, sc, verifyRun, withdrawToSelf, withdrawableBalance, type SavedRun } from "@payday/core";
import { destroyProvers, nodeProvers } from "@payday/core/node";
import { actor, createCompany, fundRun, hire, newWorker, openRun, settle, type Ctx, type Hire } from "@payday/cli/payroll";
import { savedRunPath } from "@payday/cli/verify";
import { checkDeployedCode } from "@payday/cli/demo";
import { NETWORK, ROOT, deploymentPath, link, loadDeployment } from "./lib/net.ts";
import { ensureUsdcTrustline, loadEmployer, usdcBalance } from "./circle-employer.ts";

const started = Date.now();
const log = (s: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s] ${s}`);
const PROFILE = "testnet-circle";
const dep = loadDeployment(PROFILE);
const rpc = await new Rpc(NETWORK.rpc).init();
const provers = nodeProvers();
const ctx: Ctx = { rpc, dep, provers, friendbot: NETWORK.friendbot, explorer: NETWORK.explorer, log };
const DEC = 202612;
const JAN = 202701;
const unit = 10_000_000n; // 7 decimals
// 202612: 3.00 + 3.50 + 3.50 = 10.00 USDC. 202701: 3.50 + 3.50 + 1.75 = 8.75 USDC.
const SALARIES = [3_00n * unit / 100n, 3_50n * unit / 100n, 3_50n * unit / 100n];
const NEW_SALARY = 1_75n * unit / 100n;
const WITHDRAW = 1n * unit;
const NEEDED = 18_75n * unit / 100n;
const txs: Record<string, string> = {};
const note = (label: string, hash: string) => {
  txs[label] = link(hash);
  log(`  ${label}: ${link(hash)}`);
};

try {
  const problems = await checkDeployedCode(rpc, dep);
  if (problems.length) throw new Error(`code check failed:\n  ${problems.join("\n  ")}`);
  log(`Code check passed; underlying ${dep.contracts.underlying} is Circle testnet USDC (${dep.underlying_asset!.code}:${dep.underlying_asset!.issuer})`);

  const employer = actor(loadEmployer());
  const bal = await usdcBalance(employer.address);
  if (bal === null) throw new Error("the employer has no USDC trustline: run scripts/circle-employer.ts");
  if (BigInt(Math.round(Number(bal) * 1e7)) < NEEDED) throw new Error(`the employer holds ${bal} USDC; the two months need 18.75. Fund it at https://faucet.circle.com (Stellar testnet)`);
  log(`Employer ${employer.address} holds ${bal} Circle testnet USDC`);

  const startLedger = await rpc.latestLedger();
  const co = await createCompany(ctx, "Circle USDC Co", employer);
  note("create company", co.createdTx);
  log(`  vault ${co.vault}`);

  const workers = await Promise.all([0, 1, 2].map(() => newWorker(ctx)));
  workers.forEach((w, i) => note(`worker ${i + 1} registers`, w.registerTx));
  const hires: Hire[] = [];
  for (const [i, w] of workers.entries()) {
    const h = await hire(ctx, co, w, SALARIES[i]!, DEC);
    hires.push(h);
    note(`worker ${i + 1} accepts agreement #${h.id}`, h.acceptTx);
  }

  const payBy = () => BigInt(Math.floor(Date.now() / 1000) + 7 * 86400);
  log(`Run ${DEC}: open, fund, pay`);
  note(`${DEC} open run`, (await openRun(ctx, co, DEC, payBy())).hash);
  note(`${DEC} fund run`, (await fundRun(ctx, co, DEC, hires)).hash);
  for (const [i, h] of hires.entries()) note(`${DEC} pay worker ${i + 1}`, (await settle(ctx, co, DEC, h)).hash);

  log("Worker 1 ends their agreement: 202612 is their last month");
  const leaver = hires[0]!;
  const end = new Contract(co.vault).call("end_agreement", sc.addr(leaver.worker.address), sc.u32(leaver.id), sc.u32(DEC));
  note("worker 1 ends agreement", (await rpc.send(leaver.worker.signer, end, "end_agreement")).hash);

  log("A new worker joins from 202701");
  const w4 = await newWorker(ctx);
  note("worker 4 registers", w4.registerTx);
  const h4 = await hire(ctx, co, w4, NEW_SALARY, JAN);
  note(`worker 4 accepts agreement #${h4.id}`, h4.acceptTx);

  log(`Run ${JAN}: the contract builds the roster`);
  note(`${JAN} open run`, (await openRun(ctx, co, JAN, payBy())).hash);
  const roster = (await co.vc.items(JAN)).map((it) => it.agreement_id);
  const want = [hires[1]!.id, hires[2]!.id, h4.id];
  const rosterOk = roster.length === want.length && want.every((id) => roster.includes(id)) && !roster.includes(leaver.id);
  log(`  roster ${JSON.stringify(roster)}: ${rosterOk ? "leaves out worker 1, includes worker 4" : "WRONG"}`);
  if (!rosterOk) throw new Error("the 202701 roster is not the expected one");
  const janHires = [hires[1]!, hires[2]!, h4];
  note(`${JAN} fund run`, (await fundRun(ctx, co, JAN, janHires)).hash);
  for (const h of janHires) note(`${JAN} pay worker ${workers.indexOf(h.worker) >= 0 ? workers.indexOf(h.worker) + 1 : 4}`, (await settle(ctx, co, JAN, h)).hash);

  log("Worker 2 withdraws 1 USDC to their own account");
  const w2 = hires[1]!.worker;
  if ((await usdcBalance(w2.address)) === null) {
    log("  worker 2 has no USDC trustline. The token pays a withdrawal out as a Circle testnet USDC transfer, which fails without one; adding it first");
    const t = await ensureUsdcTrustline(w2.kp);
    if (t) note("worker 2 USDC trustline", t);
  }
  const before = BigInt(Math.round(Number(await usdcBalance(w2.address)) * 1e7));
  const wd = await withdrawToSelf(rpc, provers.withdraw!, { token: dep.contracts.token, auditors: dep.contracts.auditors, account: w2.address, signer: w2.signer, keys: w2.keys, amount: WITHDRAW, onStep: (s) => log(`  withdraw: ${s}`) });
  if (wd.mergeTx) note("worker 2 merge", wd.mergeTx);
  note("worker 2 withdraws 1 USDC", wd.withdrawTx);
  const after = BigInt(Math.round(Number(await usdcBalance(w2.address)) * 1e7));
  const left = await withdrawableBalance(rpc, dep.contracts.token, w2.address, w2.keys);
  const withdrawOk = after - before === WITHDRAW && left.total === SALARIES[1]! * 2n - WITHDRAW;
  log(`  public USDC +${Number(after - before) / 1e7}; hidden balance left ${left.total === SALARIES[1]! * 2n - WITHDRAW ? "equals two salaries minus 1 USDC" : "WRONG"}`);
  if (!withdrawOk) throw new Error("the withdrawal did not move exactly 1 USDC");

  log("Saving both runs and verifying them");
  const all = await fetchRunEvents(rpc, co.vault, dep.contracts.token, startLedger);
  const vaultTxs = new Set(all.filter((e) => e.contractId === co.vault).map((e) => e.txHash));
  const runs: { period: number; result: string; saved: string }[] = [];
  for (const period of [DEC, JAN]) {
    const saved: SavedRun = {
      kind: "payday-saved-run",
      network: dep.network.passphrase,
      vault: co.vault,
      period,
      token: dep.contracts.token,
      savedAt: new Date().toISOString(),
      events: all.filter((e) => vaultTxs.has(e.txHash)),
      transactions: Object.fromEntries(Object.entries(txs).filter(([k]) => !/^\d{6} /.test(k) || k.startsWith(String(period)))),
    };
    const path = savedRunPath(co.vault, period, true);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, JSON.stringify(saved, null, 2) + "\n");
    const report = await verifyRun(rpc, dep, co.vault, period, saved);
    log(`  ${period}: ${report.label} (${path.replace(ROOT, "")})`);
    runs.push({ period, result: report.label, saved: path.replace(ROOT, "") });
  }

  const file = deploymentPath(PROFILE);
  const d = JSON.parse(readFileSync(file, "utf8"));
  d.runs = {
    employer: employer.address,
    vault: co.vault,
    periods: [DEC, JAN],
    leaver: { worker: leaver.worker.address, agreement_id: leaver.id, last_period: DEC },
    joiner: { worker: w4.address, agreement_id: h4.id, start_period: JAN },
    withdrawal: { worker: w2.address, amount_units: WITHDRAW.toString(), tx: link(wd.withdrawTx), merge_tx: wd.mergeTx ? link(wd.mergeTx) : null },
    transactions: txs,
  };
  writeFileSync(file, JSON.stringify(d, null, 2) + "\n");
  const ok = runs.every((r) => r.result === "VERIFIED");
  log(`${ok ? "PASS" : "FAIL"}: ${runs.map((r) => `${r.period} ${r.result}`).join(", ")}. Check: pnpm verify ${co.vault} ${DEC}`);
  process.exitCode = ok ? 0 : 1;
} finally {
  await destroyProvers(provers);
}
