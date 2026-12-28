// Every official run on testnet, live and from its saved copy with RPC events hidden (as after
// RPC's retention window); without a copy the result must be "VERIFIED (6 of 7 checks)".
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Rpc, selectDeployment, verifyAnyRun, type Deployment } from "@payday/core";
import { ROOT, formatReport, loadSavedRun } from "../src/verify-cmd.ts";

// The official vault of the deployment before the 24 Dec 2026 redeploy: no known factory made it.
const OLDEST_VAULT = "CDAR3XPM7XDU6GWQYZVGPN5MNYE2YNTKYVJZPFJ2UOVPQ472ODIH3MR3";

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.error(`  ✗ ${name} ${detail}`); }
};

type Dep = Deployment & { official_run?: { vault: string; period: number }; runs?: { vault: string; periods: number[] } };
const load = (f: string) => JSON.parse(readFileSync(join(ROOT, "deployments", f), "utf8")) as Dep;
const deps = ["testnet-demo-v02.json", "testnet-circle-v02.json", "testnet-demo.json", "testnet-circle.json"].map(load);
const runs = deps.flatMap((d) => [
  ...(d.official_run ? [{ dep: d, vault: d.official_run.vault, period: d.official_run.period }] : []),
  ...(d.runs ? d.runs.periods.map((period) => ({ dep: d, vault: d.runs!.vault, period })) : []),
]);

/** An RPC client whose getEvents finds nothing, as after RPC's retention window. */
async function noEventsRpc(): Promise<Rpc> {
  const r = await new Rpc(deps[0]!.network.rpc).init();
  const latest = await r.latestLedger();
  (r.server as unknown as { getEvents: unknown }).getEvents = async () => ({ events: [], latestLedger: latest, cursor: undefined, oldestLedger: latest });
  return r;
}

const live = await new Rpc(deps[0]!.network.rpc).init();
const hidden = await noEventsRpc();
for (const { dep, vault, period } of runs) {
  const name = `${dep.profile} ${vault.slice(0, 8)} ${period}`;
  const saved = loadSavedRun(vault, period);
  check(`${name}: saved copy committed`, !!saved);
  const pick = await selectDeployment(live, deps, vault);
  check(`${name}: chosen by its own factory`, pick.kind === "known" && pick.dep.profile === dep.profile, pick.kind);
  const l = await verifyAnyRun(live, deps, vault, period, saved);
  check(`${name}: VERIFIED live, 7 of 7`, l.label === "VERIFIED" && l.checks.every((c) => c.status === "passed"), l.label);
  const c = await verifyAnyRun(hidden, deps, vault, period, saved);
  const c6 = c.checks.find((x) => x.id === 6)!;
  check(`${name}: VERIFIED from the saved copy with RPC events hidden`, c.label === "VERIFIED" && c6.source === "saved copy" && c.items.every((i) => i.transferSource === "saved copy"), `${c.label} ${c6.detail}`);
}

const { vault, period } = deps[0]!.official_run!;
const fromCopy = await verifyAnyRun(hidden, deps, vault, period, loadSavedRun(vault, period));
check("the CLI output labels the saved copy", formatReport(fromCopy, "X").includes("(from saved copy)"));
const noCopy = await verifyAnyRun(hidden, deps, vault, period, undefined);
check("no RPC events, no saved copy: 'VERIFIED (6 of 7 checks)'", noCopy.label === "VERIFIED (6 of 7 checks)", noCopy.label);
check("check 6 shows 'not checked'", noCopy.checks.find((x) => x.id === 6)!.status === "not_checked" && formatReport(noCopy, "X").includes("(not checked)"));
check("never a plain VERIFIED", !/Result: VERIFIED\s*$/m.test(formatReport(noCopy, "X")));

const oldest = await verifyAnyRun(live, deps, OLDEST_VAULT, 202612);
check("a vault from no known factory is FAILED, not created by this project's current factory", oldest.label === "FAILED" && oldest.checks[0]!.detail.includes("not created by this project's current factory"), oldest.label);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
