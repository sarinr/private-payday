// pnpm demo: one fresh payroll run on testnet, end to end, with real proofs.
//   code check → company → 5 workers register → offers (sealed terms) → each
//   worker opens and checks the offer from chain, then accepts → open_run →
//   fund_run → 5 payments, with one underpayment rejected on chain first →
//   saved copy of the run's events → payday verify → VERIFIED.
// Needs only Node and pnpm: no Rust, no Stellar CLI, no secrets. All keys are
// fresh and in memory; no salary, blinding value or key is printed.
import { createHash } from "node:crypto";
import { Asset } from "@stellar/stellar-sdk";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ProverSetupError,
  Rpc,
  fetchRunEvents,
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
  hire,
  mintTestDollars,
  newWorker,
  openRun,
  rejectedPaymentOnChain,
  settle,
  txLink,
  type Ctx,
  type Hire,
} from "./payroll.ts";
import { ROOT, exitCode, formatReport, savedRunPath } from "./verify-cmd.ts";

const EXPLORER = "https://stellar.expert/explorer/testnet";
const FRIENDBOT = process.env.FRIENDBOT_URL ?? "https://friendbot.stellar.org";
const WORKERS = 5;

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

export async function runDemo(opts: { deploymentPath?: string; quiet?: boolean; official?: boolean } = {}): Promise<DemoResult> {
  const started = Date.now();
  const log = (s: string) => {
    if (!opts.quiet) console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s] ${s}`);
  };
  const dep = JSON.parse(readFileSync(opts.deploymentPath ?? join(ROOT, "deployments/testnet-demo.json"), "utf8")) as Deployment;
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

    log(`Registering ${WORKERS} workers on the confidential token...`);
    const workers = await Promise.all(Array.from({ length: WORKERS }, () => newWorker(ctx)));
    workers.forEach((w, i) => note(`worker ${i + 1} registers`, w.registerTx));

    const period = currentPeriod();
    log(`Offering hidden salaries; each worker opens the sealed terms from chain and checks them before accepting...`);
    const hires: Hire[] = [];
    for (const [i, w] of workers.entries()) {
      // Test salaries between 3,000 and 6,000 test dollars, multiples of 10 units. Never printed.
      const v = (3_000_0000000n + BigInt(Math.floor(Math.random() * 3_000)) * 1_0000000n) / 10n * 10n;
      const h = await hire(ctx, co, w, v, period);
      hires.push(h);
      note(`worker ${i + 1} accepts agreement #${h.id}`, h.acceptTx);
    }

    log(`Opening run ${period} (the contract builds the roster itself)...`);
    note("open run", (await openRun(ctx, co, period, BigInt(Math.floor(Date.now() / 1000) + 7 * 86400))).hash);
    const total = hires.reduce((s, h) => s + h.v, 0n);
    await mintTestDollars(ctx, co.employer, total);
    log("Funding the run with exactly the sum of the hidden salaries...");
    note("fund run", (await fundRun(ctx, co, period, hires)).hash);

    log("Paying each worker with a confidential transfer that must match the signed agreement...");
    let rejection;
    for (const [i, h] of hires.entries()) {
      if (i === hires.length - 1) {
        log("  Trying to underpay the last worker by one unit (real proof, submitted to testnet)...");
        rejection = await rejectedPaymentOnChain(ctx, co, period, h);
        if (rejection.txHash) note("rejected underpayment", rejection.txHash);
        log(`  rejected: ${rejection.onChainDiagnostic}; simulation said ${rejection.simulationCode !== undefined ? `Error(Contract, #${rejection.simulationCode})` : rejection.simulationError}`);
      }
      note(`pay worker ${i + 1}`, (await settle(ctx, co, period, h)).hash);
    }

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
    if (!opts.quiet) console.log("\n" + formatReport(report, EXPLORER) + "\n");
    const cost: DemoCost = {
      employer: rpc.spent.get(co.employer.address) ?? 0n,
      workers: workers.map((w) => rpc.spent.get(w.address) ?? 0n),
      total: [...rpc.spent.values()].reduce((a, b) => a + b, 0n),
      byLabel: Object.fromEntries([...rpc.spentByLabel].map(([k, v]) => [k, v.map(String)])),
    };
    log(`Estimate before the run: ${(Number(pre.estimate.total) / 1e7).toFixed(2)} XLM`);
    log(`XLM spent in fees: employer ${xlm(cost.employer)}, workers ${cost.workers.map(xlm).join(", ")}; total ${xlm(cost.total)}`);
    const seconds = Math.round((Date.now() - started) / 1000);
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
