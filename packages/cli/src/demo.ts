// pnpm demo: one fresh payroll run on testnet, end to end, with real proofs.
//   code check → company → 5 workers register → offers (sealed terms) → each
//   worker opens and checks the offer from chain, then accepts → open_run →
//   fund_run → 5 payments, with one underpayment rejected on chain first →
//   saved copy of the run's events → payday verify → VERIFIED.
// Needs only Node and pnpm: no Rust, no Stellar CLI, no secrets. All keys are
// fresh and in memory; no salary, blinding value or key is printed.
import { createHash } from "node:crypto";
import { H, randomScalar, scalarMul } from "stellar-confidential-token-sdk";
import { Asset } from "@stellar/stellar-sdk";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import {
  ProverSetupError,
  Rpc,
  auditorKey,
  buildPayment,
  confidentialAccount,
  fetchRunEvents,
  planUploadScVal,
  preparePlan,
  uploadBatches,
  verifyRun,
  type Deployment,
  type SavedRun,
} from "@payday/core";
import { destroyProvers, nodeProvers } from "@payday/core/node";
import { DemoStop, checkNetwork, preflight } from "./preflight.ts";
import {
  actor,
  friendbot,
  createCompany,
  fundRun,
  hireAll,
  prepareJoin,
  submitJoin,
  mintTestDollars,
  openRun,
  rejectedPaymentOnChain,
  txLink,
  type Ctx,
  type Hire,
} from "./payroll.ts";
import { ROOT, exitCode, formatReport, savedRunPath } from "./verify-cmd.ts";

const EXPLORER = "https://stellar.expert/explorer/testnet";
const FRIENDBOT = process.env.FRIENDBOT_URL ?? "https://friendbot.stellar.org";
const WORKERS = 5;
// Payday only has to come after the employer signs the plan; uploading and
// checking may finish after it. So payday is the measured time to fund, try
// the underpayment, make every proof and sign, plus this margin.
const PAYDAY_MARGIN_SECS = 30;

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** Committed wasm == recorded hashes == code running on testnet. */
export async function checkDeployedCode(rpc: Rpc, dep: Deployment): Promise<string[]> {
  const dir = join(ROOT, "deployments/wasm");
  const sums = Object.fromEntries(
    readFileSync(join(dir, "SHA256SUMS"), "utf8").trim().split("\n").map((l) => {
      const [h, f] = l.split(/\s+/);
      return [f!.replace(/\.wasm$/, ""), h!];
    }),
  );
  const problems: string[] = [];
  for (const [name, want] of Object.entries(dep.wasm_hashes)) {
    const file = sha256(readFileSync(join(dir, `${name}.wasm`)));
    if (file !== sums[name]) problems.push(`${name}.wasm does not match SHA256SUMS`);
    if (file !== want) problems.push(`${name}.wasm is not the deployed ${name}`);
  }
  const onChain: [string, string][] = [
    [dep.contracts.factory, "payday_factory"],
    [dep.contracts.token, "confidential_usdc"],
    [dep.contracts.verifier, "confidential_verifier_example"],
    [dep.contracts.auditors, "confidential_auditor_example"],
    // The test dollar is our wasm; a Stellar Asset Contract (Circle testnet USDC) is not.
    ...(dep.wasm_hashes.demo_faucet ? ([[dep.contracts.underlying, "demo_faucet"]] as [string, string][]) : []),
  ];
  for (const [id, name] of onChain) {
    const h = await rpc.contractWasmHash(id);
    if (h !== dep.wasm_hashes[name]) problems.push(`${name} on testnet runs ${h}, not the committed file`);
  }
  if (!dep.wasm_hashes.demo_faucet) problems.push(...underlyingAssetProblems(dep, await rpc.contractWasmHash(dep.contracts.underlying)));
  const cfg = await rpc.view<{ vault_wasm: Uint8Array }>(dep.contracts.factory, "config");
  if (Buffer.from(cfg.vault_wasm).toString("hex") !== dep.wasm_hashes.payday_vault) problems.push("the factory deploys a different vault code");
  return problems;
}

/** A deployment without our test dollar must name a Stellar Asset Contract: its address derived from code + issuer, no wasm. */
export function underlyingAssetProblems(dep: Deployment, wasmHash: string | null): string[] {
  const a = dep.underlying_asset;
  if (!a) return ["the deployment names neither the test dollar nor an asset code and issuer"];
  const problems: string[] = [];
  const derived = new Asset(a.code, a.issuer).contractId(dep.network.passphrase);
  if (derived !== dep.contracts.underlying) problems.push(`the underlying ${dep.contracts.underlying} is not the asset contract of ${a.code}:${a.issuer} (${derived})`);
  if (wasmHash !== null) problems.push("the underlying runs wasm, so it is not a Stellar Asset Contract");
  return problems;
}

function currentPeriod(): number {
  const d = new Date();
  return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1;
}

export interface DemoCost {
  employer: bigint;
  /** The unrelated account that uploaded, checked and paid. */
  stranger?: bigint;
  workers: bigint[];
  total: bigint;
  byLabel: Record<string, string[]>;
}

export const xlm = (stroops: bigint) => `${(Number(stroops) / 1e7).toFixed(2)} XLM`;

export interface DemoResult {
  cost: DemoCost;
  vault: string;
  period: number;
  label: string;
  seconds: number;
  savedRun: string;
  transactions: Record<string, string>;
}

export async function runDemo(opts: { deploymentPath?: string; quiet?: boolean; official?: boolean; leaveForAgent?: boolean } = {}): Promise<DemoResult> {
  const started = Date.now();
  const log = (s: string) => {
    if (!opts.quiet) console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s] ${s}`);
  };
  const stages: [string, number][] = [];
  let stageAt = Date.now();
  const stage = (name: string) => {
    stages.push([name, (Date.now() - stageAt) / 1000]);
    stageAt = Date.now();
  };
  const dep = JSON.parse(readFileSync(opts.deploymentPath ?? join(ROOT, "deployments/testnet-demo-v02.json"), "utf8")) as Deployment;
  const rpc = await new Rpc(dep.network.rpc).init();
  log(`Private Payday demo on Stellar testnet (protocol ${rpc.protocol})`);
  log(`Deployment ${dep.profile}: factory ${dep.contracts.factory}`);
  log(`Money: ${dep.contracts.underlying_kind}`);

  await checkNetwork(rpc);
  const startLedger = await rpc.latestLedger();
  const problems = await checkDeployedCode(rpc, dep);
  if (problems.length) throw new Error(`code check failed:\n  ${problems.join("\n  ")}`);
  log("Code check: the committed wasm files are the code deployed on testnet");

  const provers = nodeProvers();
  const ctx: Ctx = { rpc, dep, provers, friendbot: FRIENDBOT, explorer: EXPLORER, log };
  const txs: Record<string, string> = {};
  const note = (label: string, hash: string) => {
    txs[label] = txLink(ctx, hash);
    log(`  ${label}: ${txLink(ctx, hash)}`);
  };

  try {
    log("Creating a company (the factory deploys a fresh vault; first proof downloads the prover setup)...");
    const employer = actor();
    await friendbot(ctx, employer.kp);
    const pre = await preflight(ctx, employer);
    const co = await createCompany(ctx, "Demo Co", employer);
    note("create company", co.createdTx);
    log(`  vault ${co.vault}`);

    stage("code check and company");
    log(`${WORKERS} workers join with their own auditor keys: every proof is made at once, then the joins are sent one after another...`);
    const invite = new Uint8Array(randomBytes(32));
    const ready = await Promise.all(Array.from({ length: WORKERS }, () => prepareJoin(ctx)));
    const workers = [];
    for (const p of ready) workers.push(await submitJoin(ctx, p, co.vault, invite));
    workers.forEach((w, i) => note(`worker ${i + 1} joins`, w.registerTx));
    stage("workers join");

    const period = currentPeriod();
    log(`Offering hidden salaries in one transaction; each worker opens the sealed terms from chain and checks them before accepting...`);
    // Test salaries between 3,000 and 6,000 test dollars, multiples of 10 units. Never printed.
    const hires: Hire[] = await hireAll(ctx, co, workers.map((w) => ({ worker: w, v: (3_000_0000000n + BigInt(Math.floor(Math.random() * 3_000)) * 1_0000000n) / 10n * 10n })), period);
    note("offers (one transaction)", hires[0]!.offerTx);
    hires.forEach((h, i) => note(`worker ${i + 1} accepts agreement #${h.id}`, h.acceptTx));
    stage("offers and signatures");

    // One payment proof from random data: how long a proof takes on this machine.
    const t0 = Date.now();
    await buildPayment(provers, { vaultKeys: co.vaultKeys, state: { v: 10_000_0000000n, r: randomScalar() }, amount: 1_0000000n, rA: randomScalar(), workerPvk: scalarMul(randomScalar(), H), auditorRecipient: scalarMul(randomScalar(), H), auditorSender: scalarMul(randomScalar(), H) });
    const proofSecs = (Date.now() - t0) / 1000;
    // Open, mint and fund (about 6 s each), the underpayment (a proof and a send), every plan proof, and signing.
    const toSigning = () => Math.ceil(18 + (proofSecs + 8) + WORKERS * proofSecs + 8 + PAYDAY_MARGIN_SECS);
    let payBy = BigInt(Math.floor(Date.now() / 1000) + toSigning());
    log(`A payment proof takes ${proofSecs.toFixed(1)} s here. Opening run ${period} with payday in ${Number(payBy) - Math.floor(Date.now() / 1000)} s, just after the plan will be signed...`);
    note("open run", (await openRun(ctx, co, period, payBy)).hash);
    // Before any money moves, the run can still be cancelled: if signing would now miss payday, reopen it later.
    if (Math.floor(Date.now() / 1000) + toSigning() - 6 > Number(payBy)) {
      note("cancel run (payday too close)", (await ctx.rpc.send(co.employer.signer, co.vc.cancelRunOp(period), "cancel_run")).hash);
      payBy = BigInt(Math.floor(Date.now() / 1000) + toSigning() + 30);
      log(`Signing would have missed payday, so the run is opened again with payday in ${Number(payBy) - Math.floor(Date.now() / 1000)} s`);
      note("open run again", (await openRun(ctx, co, period, payBy)).hash);
    }
    const total = hires.reduce((s, h) => s + h.v, 0n);
    await mintTestDollars(ctx, co.employer, total);
    log("Funding the run with exactly the sum of the hidden salaries...");
    note("fund run", (await fundRun(ctx, co, period, hires)).hash);
    stage("open and fund");

    log("Trying to underpay the last worker by one unit (real proof, submitted to testnet)...");
    const rejection = await rejectedPaymentOnChain(ctx, co, period, hires[hires.length - 1]!);
    if (rejection.txHash) note("rejected underpayment", rejection.txHash);
    log(`  rejected: ${rejection.onChainDiagnostic}; simulation said ${rejection.simulationCode !== undefined ? `Error(Contract, #${rejection.simulationCode})` : rejection.simulationError}`);

    stage("refused underpayment");
    log("Preparing payday: every payment is made now, in order, and the employer signs their hashes once...");
    const vacct = await confidentialAccount(rpc, dep.contracts.token, co.vault);
    const kAudS = await auditorKey(rpc, dep.contracts.auditors, vacct.auditorId);
    const prepared = await preparePlan(provers, {
      vaultKeys: co.vaultKeys,
      state: co.state,
      auditorSender: kAudS,
      items: await Promise.all(hires.map(async (h) => {
        const w = await confidentialAccount(rpc, dep.contracts.token, h.worker.address);
        return { agreementId: h.id, amount: h.v, rA: h.rA, workerPvk: w.viewingKey, auditorRecipient: await auditorKey(rpc, dep.contracts.auditors, w.auditorId) };
      })),
    });
    note("employer signs the plan", (await rpc.send(co.employer.signer, co.vc.signPlanOp(period, prepared.payments.map((p) => p.agreementId), prepared.payments.map((p) => p.hash)), "sign_plan")).hash);
    // The employer and vault keys are not used again: drop them.
    (co as { vaultKeys?: unknown }).vaultKeys = undefined;
    (co.employer as { signer?: unknown }).signer = undefined;
    (co.employer as { kp?: unknown }).kp = undefined;
    log(`  the employer and vault keys are dropped; an unrelated account does the rest (signed ${Number(payBy) - Math.floor(Date.now() / 1000)} s before payday)`);
    stage("prepare and sign");

    const stranger = actor();
    await friendbot(ctx, stranger.kp);
    log(`Unrelated account ${stranger.address}: uploads, checks, and on payday pays`);
    for (const b of uploadBatches(prepared.payments.length)) {
      note(`upload payments ${b[0]! + 1}-${b[b.length - 1]! + 1}`, (await rpc.send(stranger.signer, co.vc.uploadPlanOp(b.map((i) => planUploadScVal(i, prepared.payments[i]!))), "upload_plan")).hash);
    }
    let plan = await co.vc.plan();
    while (plan && plan.armed_at === 0n) {
      note(`check payments to #${Math.min(plan.ids.length, plan.checked + 3)}`, (await rpc.send(stranger.signer, co.vc.checkPlanOp(3), "check_plan")).hash);
      plan = await co.vc.plan();
    }
    log(`Payday is set for ${new Date(Number(payBy) * 1000).toISOString()}; the plan can no longer change`);
    stage("upload and check (unrelated account)");
    if (opts.leaveForAgent) {
      log(`Left for an agent: vault ${co.vault}, month ${period}. Nobody here pays it.`);
      return { cost: { employer: 0n, workers: [], total: 0n, byLabel: {} }, vault: co.vault, period, label: "ARMED", seconds: Math.round((Date.now() - started) / 1000), savedRun: "", transactions: txs };
    }
    const wait = Number(payBy) - Math.floor(Date.now() / 1000) + 6;
    if (wait > 0) {
      log(`Waiting ${wait} s for payday...`);
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
    stage("wait for payday");
    while (plan) {
      note(`pay workers ${plan.paid + 1}-${Math.min(plan.ids.length, plan.paid + 3)} (unrelated account)`, (await rpc.send(stranger.signer, co.vc.payPlanOp(3), "pay_plan")).hash);
      plan = await co.vc.plan();
    }
    stage("pay (unrelated account)");

    log("Saving a copy of the run's events, so check 6 stays possible after RPC drops them...");
    // The token is shared: keep only transactions that touch this vault.
    const all = await fetchRunEvents(rpc, co.vault, dep.contracts.token, startLedger);
    const vaultTxs = new Set(all.filter((e) => e.contractId === co.vault).map((e) => e.txHash));
    const events = all.filter((e) => vaultTxs.has(e.txHash));
    const saved: SavedRun = {
      kind: "payday-saved-run",
      network: dep.network.passphrase,
      vault: co.vault,
      period,
      token: dep.contracts.token,
      savedAt: new Date().toISOString(),
      events,
      transactions: txs,
    };
    const savedPath = savedRunPath(co.vault, period, opts.official === true);
    mkdirSync(join(savedPath, ".."), { recursive: true });
    writeFileSync(savedPath, JSON.stringify(saved, null, 2) + "\n");
    log(`  ${events.length} events → ${savedPath.replace(ROOT, "")}`);

    log("Verifying from Stellar RPC only (payday verify)...");
    const report = await verifyRun(rpc, dep, co.vault, period, saved);
    stage("save events and verify");
    if (!opts.quiet) console.log("\n" + formatReport(report, EXPLORER) + "\n");
    const cost: DemoCost = {
      employer: rpc.spent.get(co.employer.address) ?? 0n,
      stranger: rpc.spent.get(stranger.address) ?? 0n,
      workers: workers.map((w) => rpc.spent.get(w.address) ?? 0n),
      total: [...rpc.spent.values()].reduce((a, b) => a + b, 0n),
      byLabel: Object.fromEntries([...rpc.spentByLabel].map(([k, v]) => [k, v.map(String)])),
    };
    log(`Estimate before the run: ${(Number(pre.estimate.total) / 1e7).toFixed(2)} XLM`);
    log(`XLM spent in fees: employer ${xlm(cost.employer)}, workers ${cost.workers.map(xlm).join(", ")}; total ${xlm(cost.total)}`);
    const seconds = Math.round((Date.now() - started) / 1000);
    log(`Stage times: ${stages.map(([n, t]) => `${n} ${t.toFixed(0)} s`).join("; ")}`);
    log(`Done in ${Math.floor(seconds / 60)} min ${seconds % 60} s: ${report.label}`);
    log(`Check it yourself: pnpm verify ${co.vault} ${period}`);
    if (exitCode(report) !== 0) throw new Error(`verification ended ${report.label}`);
    return { cost, vault: co.vault, period, label: report.label, seconds, savedRun: savedPath, transactions: txs };
  } catch (e) {
    if (e instanceof ProverSetupError) {
      console.error(`\nProver setup failed.\n${e.message}`);
    }
    if (e instanceof DemoStop) console.error(`\nThe demo did not start: ${e.message}`);
    throw e;
  } finally {
    await destroyProvers(provers);
  }
}
