// One command after a testnet reset: deploy everything from the committed
// wasm, run the official demo (its saved copy lands in deployments/runs), and
// prepare the "Try to cheat" run. Needs only Node and pnpm.
// Usage: pnpm run redeploy:testnet
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDemo } from "@payday/cli/demo";
import { ROOT } from "./lib/net.ts";
import { deploy } from "./deploy.ts";
import { cheatRun } from "./cheat-run.ts";

const t0 = Date.now();
await deploy("testnet-demo");
const demo = await runDemo({ official: true });
// `pnpm verify` with no arguments checks this run.
const depFile = join(ROOT, "deployments/testnet-demo.json");
const dep = JSON.parse(readFileSync(depFile, "utf8"));
dep.official_run = { vault: demo.vault, period: demo.period };
writeFileSync(depFile, JSON.stringify(dep, null, 2) + "\n");
await cheatRun();
console.log(`\nredeployed in ${Math.round((Date.now() - t0) / 1000)} s. Demo run: ${demo.vault} ${demo.period} → ${demo.label}`);
console.log("Commit deployments/ (testnet-demo.json, runs/, testnet-demo.cheat.json).");
