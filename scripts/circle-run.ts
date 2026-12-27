// Two months in Circle testnet USDC: a worker leaves, one joins; December funded from Stellar, January
// from Base Sepolia over CCTP. Usage: EVM_KEY_FILE=<file> pnpm exec tsx scripts/circle-run.ts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Rpc, computeRunFunding, fetchRunEvents, verifyRun, withdrawToSelf, withdrawableBalance, type SavedRun } from "@payday/core";
import { destroyProvers, nodeProvers } from "@payday/core/node";
import { actor, createCompany, fundRun, hireAll, prepareJoin, settle, submitJoin, type Ctx, type Hire } from "@payday/cli/payroll";
import { savedRunPath } from "@payday/cli/verify";
import { checkDeployedCode } from "@payday/cli/demo";
import { fundFromEvm } from "@payday/cli/fund";
import { NETWORK, ROOT, deploymentPath, link, loadDeployment } from "./lib/net.ts";

process.env.CIRCLE_PROFILE = "v02";
const { ensureUsdcTrustline, loadEmployer, usdcBalance } = await import("./circle-employer.ts");

const started = Date.now();
const log = (s: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s] ${s}`);
const PROFILE = "testnet-circle-v02";
const EVM_KEY = process.env.EVM_KEY_FILE;
if (!EVM_KEY) throw new Error("set EVM_KEY_FILE to a Base Sepolia key file ({ \"key\": \"0x…\" }, mode 600)");
const dep = loadDeployment(PROFILE);
const rpc = await new Rpc(NETWORK.rpc).init();
const provers = nodeProvers();
const ctx: Ctx = { rpc, dep, provers, friendbot: NETWORK.friendbot, explorer: NETWORK.explorer, log };
const DEC = 202612;
const JAN = 202701;
const unit = 10_000_000n; // 7 decimals on Stellar
// 202612: 3.00 + 3.50 + 3.50 = 10.00 USDC from Stellar. 202701: 3.50 + 3.50 + 1.75 = 8.75 USDC from Base Sepolia.
const SALARIES = [300n, 350n, 350n].map((c) => (c * unit) / 100n);
const NEW_SALARY = (175n * unit) / 100n;
const WITHDRAW = unit;
const txs: Record<string, string> = {};
const note = (label: string, hash: string, url = link(hash)) => {
  txs[label] = url;
  log(`  ${label}: ${url}`);
};

try {
  const problems = await checkDeployedCode(rpc, dep);
  if (problems.length) throw new Error(`code check failed:\n  ${problems.join("\n  ")}`);
  log(`Code check passed; the money is Circle testnet USDC (${dep.underlying_asset!.code}:${dep.underlying_asset!.issuer})`);

  const employer = actor(loadEmployer());
  const bal = await usdcBalance(employer.address);
  if (bal === null) throw new Error("the employer has no USDC trustline: run scripts/circle-employer.ts --v02");
  if (BigInt(Math.round(Number(bal) * 1e7)) < 10n * unit) throw new Error(`the employer holds ${bal} USDC; December needs 10. Fund it at https://faucet.circle.com (Stellar testnet)`);
  log(`Employer ${employer.address} holds ${bal} Circle testnet USDC`);

  const startLedger = await rpc.latestLedger();
  const co = await createCompany(ctx, "Circle USDC Co", employer);
  note("create company", co.createdTx);
  log(`  vault ${co.vault}`);

  const invite = new Uint8Array(randomBytes(32));
  const ready = await Promise.all([0, 1, 2].map(() => prepareJoin(ctx)));
  const workers = [];
  for (const p of ready) workers.push(await submitJoin(ctx, p, co.vault, invite));
  workers.forEach((w, i) => note(`worker ${i + 1} joins`, w.registerTx));
  const hires: Hire[] = await hireAll(ctx, co, workers.map((worker, i) => ({ worker, v: SALARIES[i]! })), DEC);
  note("offers (one transaction)", hires[0]!.offerTx);
  hires.forEach((h, i) => note(`worker ${i + 1} accepts agreement #${h.id}`, h.acceptTx));

  const payBy = () => BigInt(Math.floor(Date.now() / 1000) + 7 * 86400);
  log(`Run ${DEC}: open, fund from Stellar, pay`);
  note(`${DEC} open run`, (await ctx.rpc.send(co.employer.signer, co.vc.openRunOp(DEC, payBy()), "open_run")).hash);
  note(`${DEC} fund run from Stellar`, (await fundRun(ctx, co, DEC, hires)).hash);
  for (const [i, h] of hires.entries()) note(`${DEC} pay worker ${i + 1}`, (await settle(ctx, co, DEC, h)).hash);

  log("Worker 1 ends their agreement: 202612 is their last month");
  const leaver = hires[0]!;
  note("worker 1 ends agreement", (await rpc.send(leaver.worker.signer, co.vc.endAgreementOp(leaver.worker.address, leaver.id, DEC), "end_agreement")).hash);

  log("A new worker joins from 202701");
  const w4 = await submitJoin(ctx, await prepareJoin(ctx), co.vault, invite);
  note("worker 4 joins", w4.registerTx);
  const [h4] = await hireAll(ctx, co, [{ worker: w4, v: NEW_SALARY }], JAN);
  note(`worker 4 accepts agreement #${h4!.id}`, h4!.acceptTx);

  log(`Run ${JAN}: the contract builds the roster`);
  note(`${JAN} open run`, (await ctx.rpc.send(co.employer.signer, co.vc.openRunOp(JAN, payBy()), "open_run")).hash);
  const roster = (await co.vc.items(JAN)).map((it) => it.agreement_id);
  const want = [hires[1]!.id, hires[2]!.id, h4!.id];
  const rosterOk = roster.length === want.length && want.every((id) => roster.includes(id)) && !roster.includes(leaver.id);
  log(`  roster ${JSON.stringify(roster)}: ${rosterOk ? "leaves out worker 1, includes worker 4" : "WRONG"}`);
  if (!rosterOk) throw new Error("the 202701 roster is not the expected one");
  const janHires = [hires[1]!, hires[2]!, h4!];

  log(`Run ${JAN}: the employer commits the total, then USDC comes from Base Sepolia over CCTP`);
  const f = computeRunFunding(janHires.map((h) => ({ v: h.v, rA: h.rA })));
  note(`${JAN} commit funding`, (await rpc.send(co.employer.signer, co.vc.commitFundingOp(JAN, f.total, f.rSum), "commit_funding")).hash);
  const evm = await fundFromEvm(rpc, co.vault, JAN, "Base Sepolia", EVM_KEY, { log: (s) => log(`  ${s}`) });
  note(`${JAN} Base Sepolia burn`, evm.burnTx, evm.burnLink);
  note(`${JAN} delivery on Stellar`, evm.mintTx);
  note(`${JAN} fund run from the vault balance`, evm.fundTx);
  co.state = { v: co.state.v + f.total, r: co.state.r };
  for (const h of janHires) note(`${JAN} pay worker ${h === h4 ? 4 : hires.indexOf(h) + 1}`, (await settle(ctx, co, JAN, h)).hash);

  log("Worker 2 withdraws 1 USDC to their own account");
  const w2 = hires[1]!.worker;
  if ((await usdcBalance(w2.address)) === null) {
    log("  worker 2 adds a USDC trustline first: a withdrawal pays out Circle testnet USDC");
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
  log(`  public USDC +${Number(after - before) / 1e7}; hidden balance left ${withdrawOk ? "equals two salaries minus 1 USDC" : "WRONG"}`);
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
    log(`  ${period}: ${report.label}, ${report.checks.filter((c) => c.status === "passed").length}/${report.checks.length} checks (${path.replace(ROOT, "")})`);
    runs.push({ period, result: report.label, saved: path.replace(ROOT, "") });
  }

  const file = deploymentPath(PROFILE);
  const d = JSON.parse(readFileSync(file, "utf8"));
  d.runs = {
    employer: employer.address,
    vault: co.vault,
    periods: [DEC, JAN],
    funding: { [DEC]: "Stellar", [JAN]: "Base Sepolia over Circle CCTP V2" },
    leaver: { worker: leaver.worker.address, agreement_id: leaver.id, last_period: DEC },
    joiner: { worker: w4.address, agreement_id: h4!.id, start_period: JAN },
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
