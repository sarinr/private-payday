// payday verify [<vault> <period>]: public verification from Stellar RPC
// only. Check 6 may use a saved copy of the run's events when RPC no
// longer has them. Exit codes: 0 VERIFIED, 1 FAILED, 2 INCOMPLETE,
// 3 COULD_NOT_CHECK, 4 NO_RUN.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { EXIT_CODES, Rpc, SALARY_PROOF_MAX_BYTES, checkSalaryProof, formatAmount, monthName, verifyAnyRun, type Deployment, type SavedRun, type VerificationReport } from "@payday/core";

export const ROOT = new URL("../../..", import.meta.url).pathname;

/** Official runs are committed in deployments/runs; other demo runs go to the git-ignored .runs. */
export function savedRunPath(vault: string, period: number, official = false): string {
  return join(ROOT, official ? "deployments/runs" : ".runs", `${vault}-${period}.json`);
}

export function loadSavedRun(vault: string, period: number, explicit?: string): SavedRun | undefined {
  const candidates = explicit ? [explicit] : [savedRunPath(vault, period, true), savedRunPath(vault, period)];
  const p = candidates.find((c) => existsSync(c));
  return p ? (JSON.parse(readFileSync(p, "utf8")) as SavedRun) : undefined;
}

const MARK: Record<string, string> = { passed: "PASS", failed: "FAIL", incomplete: "OPEN", not_checked: "----" };

export function formatReport(r: VerificationReport, explorer: string): string {
  const out: string[] = [];
  out.push(`Vault ${r.vault}, period ${r.period}`);
  if (r.company) {
    out.push(`Company "${r.company.name}", employer ${r.company.employer}`);
    out.push(`Reclaim delay: ${r.company.reclaimDelaySecs} s${r.company.reclaimDelayNote === "demo setting" ? " (demo setting)" : ""}`);
  }
  if (r.run) {
    out.push(`Run: ${r.run.status}, ${r.run.settled}/${r.run.rosterLen} paid, ${r.run.reclaimed} reclaimed, total ${formatAmount(r.run.total, r.asset)} (public by design)`);
    if (r.run.reopened > 0) out.push(`Reopened after cancel: ${r.run.reopened} time(s)`);
    if (r.run.overdue) out.push("Overdue: pay_by has passed and the run is not closed");
  }
  out.push("");
  for (const c of r.checks) {
    out.push(`  [${MARK[c.status]}] ${c.id}. ${c.name}: ${c.detail}${c.status === "not_checked" ? " (not checked)" : ""}`);
  }
  if (r.items.length) {
    out.push("");
    out.push("  Workers (no amounts are shown or known to this tool):");
    for (const it of r.items) {
      const m = it.match === null ? "not paid yet" : it.match ? "match" : "NO MATCH";
      const tx = it.transferTx ? ` ${explorer}/tx/${it.transferTx}${it.transferSource === "saved copy" ? " (from saved copy)" : ""}` : "";
      out.push(`    #${it.agreementId} ${it.worker} ${it.status} — ${m}${tx}`);
    }
  }
  if (r.message) {
    out.push("");
    out.push(r.message);
  }
  if (r.problem) out.push(`Details: ${r.problem.error}`);
  out.push("");
  out.push(`Result: ${r.label}`);
  return out.join("\n");
}

/** Deployment files the CLI knows, in order: the first is the default. */
export const KNOWN_DEPLOYMENTS = ["testnet-demo.json", "testnet-circle.json", "testnet-demo-v02.json", "testnet-circle-v02.json"];

export const exitCode = (r: VerificationReport) => EXIT_CODES[r.result];

export async function verifyCommand(argv: string[]): Promise<number> {
  const flag = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--json") continue;
    if (a.startsWith("--")) i++; // flag with a value
    else positional.push(a);
  }
  // The known deployments: the default test-dollar one first, then Circle testnet USDC.
  // --deployment names exactly one instead.
  const depPaths = flag("deployment") ? [flag("deployment")!] : KNOWN_DEPLOYMENTS.map((f) => join(ROOT, "deployments", f)).filter((p) => existsSync(p));
  const deps = depPaths.map((p) => JSON.parse(readFileSync(p, "utf8")) as Deployment & { official_run?: { vault: string; period: number } });
  const dep = deps[0]!;
  let [vault, periodStr] = positional;
  if (!vault && dep.official_run) {
    // No arguments: the official demo run saved in the repo. Reads only.
    vault = dep.official_run.vault;
    periodStr = String(dep.official_run.period);
    console.log(`Verifying the official demo run (deployments/runs/${vault}-${periodStr}.json)\n`);
  }
  if (!vault || !periodStr) {
    console.error("usage: payday verify [<vault> <period>] [--deployment deployments/testnet-demo.json] [--saved file] [--rpc url] [--json]");
    return 1;
  }
  const period = Number(periodStr);
  const rpc = await new Rpc(flag("rpc") ?? dep.network.rpc).init();
  const saved = loadSavedRun(vault, period, flag("saved"));
  const report = await verifyAnyRun(rpc, deps, vault, period, saved);
  if (!argv.includes("--json") && report.deployment && deps.length > 1) console.log(`Deployment: ${report.deployment} (its factory created this vault)\n`);
  if (argv.includes("--json")) {
    console.log(JSON.stringify(report, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  } else {
    console.log(formatReport(report, "https://stellar.expert/explorer/testnet"));
  }
  return exitCode(report);
}

/**
 * payday proof <file>: checks a worker's salary proof against chain data.
 * Exit codes: 0 paid, 1 does not match or not paid yet, 2 invalid file, 3 could not check.
 */
export async function proofCommand(argv: string[]): Promise<number> {
  const path = argv.find((a) => !a.startsWith("--"));
  if (!path) {
    console.error("usage: payday proof <file>");
    return 2;
  }
  if (!existsSync(path)) {
    console.error(`no such file: ${path}`);
    return 2;
  }
  const buf = readFileSync(path);
  const text = buf.length > SALARY_PROOF_MAX_BYTES ? buf.subarray(0, SALARY_PROOF_MAX_BYTES + 1).toString("utf8") : buf.toString("utf8");
  const deps = KNOWN_DEPLOYMENTS.map((f) => join(ROOT, "deployments", f)).filter((p) => existsSync(p)).map((p) => JSON.parse(readFileSync(p, "utf8")) as Deployment);
  const rpc = await new Rpc(deps[0]!.network.rpc).init();
  const r = await checkSalaryProof(rpc, deps, text);
  switch (r.result) {
    case "PAID":
      console.log(`Paid: worker ${r.worker} was paid ${formatAmount(r.amount, r.asset)} for ${monthName(r.period)} (${r.period})`);
      console.log(`Company "${r.company.name}", employer ${r.company.employer}, vault ${r.company.vault}, agreement ${r.agreementId}`);
      console.log("Not proven: that whoever shows this file controls the worker account, or who the employer is in real life.");
      return 0;
    case "MISMATCH":
      console.log(`This proof does not match the payroll: ${r.reason}.`);
      return 1;
    case "NOT_PAID":
      console.log(`Not paid yet: ${r.reason}.`);
      return 1;
    case "INVALID_FILE":
      console.log(`Not a valid salary proof: ${r.reason}.`);
      return 2;
    case "COULD_NOT_CHECK":
      console.log(`Could not check: Stellar RPC did not answer when reading ${r.what}. Try again in a minute.`);
      return 3;
  }
}
