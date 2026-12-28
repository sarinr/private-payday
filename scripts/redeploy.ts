// After a testnet reset: deploy from the committed wasm, run the official demo and the underpay target.
// Usage: pnpm run redeploy:testnet
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDemo } from "@payday/cli/demo";
import { ROOT } from "./lib/net.ts";
import { deploy } from "./deploy.ts";
import { cheatRun } from "./cheat-run.ts";

const t0 = Date.now();
await deploy("testnet-demo-v02");
const demo = await runDemo({ official: true });
// `pnpm verify` with no arguments checks this run.
const depFile = join(ROOT, "deployments/testnet-demo-v02.json");
const dep = JSON.parse(readFileSync(depFile, "utf8"));
dep.official_run = { vault: demo.vault, period: demo.period };
writeFileSync(depFile, JSON.stringify(dep, null, 2) + "\n");
await cheatRun();
console.log(`\nredeployed in ${Math.round((Date.now() - t0) / 1000)} s. Demo run: ${demo.vault} ${demo.period} → ${demo.label}`);
console.log("Commit deployments/ (testnet-demo-v02.json, runs/, testnet-demo-v02.cheat.json).");
