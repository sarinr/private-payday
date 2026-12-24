// Live check against the real official run on testnet (A4): make the RPC
// client return no events, then check 6 must come from the saved copy, and
// with no saved copy the result must be "VERIFIED (6 of 7 checks)".
// Needs network access. Run: pnpm --filter @payday/cli test:live
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Rpc, selectDeployment, verifyAnyRun, verifyRun, type Deployment } from "@payday/core";

// The official vault of the deployment before the 24 Dec 2026 redeploy.
const OLD_VAULT = "CDAR3XPM7XDU6GWQYZVGPN5MNYE2YNTKYVJZPFJ2UOVPQ472ODIH3MR3";
import { ROOT, formatReport, loadSavedRun } from "../src/verify-cmd.ts";

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.error(`  ✗ ${name} ${detail}`); }
};

const dep = JSON.parse(readFileSync(join(ROOT, "deployments/testnet-demo.json"), "utf8")) as Deployment & { official_run: { vault: string; period: number } };
const { vault, period } = dep.official_run;
const saved = loadSavedRun(vault, period);

/** An RPC client whose getEvents finds nothing, as after RPC's retention window. */
async function noEventsRpc(): Promise<Rpc> {
  const r = await new Rpc(dep.network.rpc).init();
  const latest = await r.latestLedger();
  (r.server as unknown as { getEvents: unknown }).getEvents = async () => ({ events: [], latestLedger: latest, cursor: undefined, oldestLedger: latest });
  return r;
}

console.log(`official run ${vault} ${period}`);
const live = await verifyRun(await new Rpc(dep.network.rpc).init(), dep, vault, period, saved);
check("with RPC events: VERIFIED", live.label === "VERIFIED", live.label);

const fromCopy = await verifyRun(await noEventsRpc(), dep, vault, period, saved);
const c6 = fromCopy.checks.find((c) => c.id === 6)!;
check("no RPC events + saved copy: VERIFIED", fromCopy.label === "VERIFIED", fromCopy.label);
check("check 6 passed from the saved copy", c6.status === "passed" && c6.source === "saved copy" && c6.detail.includes("from saved copy"), c6.detail);
check("worker rows link the saved copy", fromCopy.items.every((i) => i.transferSource === "saved copy"));
check("CLI output labels it", formatReport(fromCopy, "X").includes("(from saved copy)"));

const noCopy = await verifyRun(await noEventsRpc(), dep, vault, period, undefined);
const c6b = noCopy.checks.find((c) => c.id === 6)!;
check("no RPC events, no saved copy: 'VERIFIED (6 of 7 checks)'", noCopy.label === "VERIFIED (6 of 7 checks)", noCopy.label);
check("check 6 shows 'not checked'", c6b.status === "not_checked" && formatReport(noCopy, "X").includes("(not checked)"));
check("never a plain VERIFIED", !/Result: VERIFIED\s*$/m.test(formatReport(noCopy, "X")));

// Circle testnet USDC: both months, chosen by factory, live and from saved copies.
const circle = JSON.parse(readFileSync(join(ROOT, "deployments/testnet-circle.json"), "utf8")) as Deployment & { runs: { vault: string; periods: number[] } };
const deps = [dep, circle];
const rpcLive = await new Rpc(dep.network.rpc).init();
const pick = await selectDeployment(rpcLive, deps, circle.runs.vault);
check("the Circle vault is chosen by the Circle factory", pick.kind === "known" && pick.dep.profile === "testnet-circle", pick.kind);
const pickOfficial = await selectDeployment(rpcLive, deps, vault);
check("the official vault is chosen by the test-dollar factory", pickOfficial.kind === "known" && pickOfficial.dep.profile === "testnet-demo", pickOfficial.kind);
const pickOld = await selectDeployment(rpcLive, deps, OLD_VAULT);
check("a vault from the earlier factory is from no known factory", pickOld.kind === "unknown", pickOld.kind);
const oldReport = await verifyAnyRun(rpcLive, deps, OLD_VAULT, 202612);
check("…and verifies as FAILED, not created by this project's current factory", oldReport.label === "FAILED" && oldReport.checks[0]!.detail.includes("not created by this project's current factory"), oldReport.label);
for (const p of circle.runs.periods) {
  const savedC = loadSavedRun(circle.runs.vault, p);
  check(`Circle ${p}: saved copy committed`, !!savedC);
  const l = await verifyAnyRun(rpcLive, deps, circle.runs.vault, p, savedC);
  check(`Circle ${p}: VERIFIED live, amounts in USDC`, l.label === "VERIFIED" && l.deployment === "testnet-circle" && l.asset.symbol === "USDC" && l.asset.decimals === 7, `${l.label} ${l.asset.symbol}`);
  const c = await verifyAnyRun(await noEventsRpc(), deps, circle.runs.vault, p, savedC);
  check(`Circle ${p}: VERIFIED from the saved copy with RPC events hidden`, c.label === "VERIFIED" && c.checks.find((x) => x.id === 6)!.source === "saved copy", c.label);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
