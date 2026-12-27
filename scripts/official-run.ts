// The official test dollar run: `pnpm demo`, saved to deployments/runs and
// recorded in deployments/testnet-demo-v02.json, so `pnpm verify` with no
// arguments and the web app's home page check it.
// Usage: pnpm exec tsx scripts/official-run.ts
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDemo } from "@payday/cli/demo";
import { ROOT } from "./lib/net.ts";

const demo = await runDemo({ official: true });
const file = join(ROOT, "deployments/testnet-demo-v02.json");
const dep = JSON.parse(readFileSync(file, "utf8"));
dep.official_run = { vault: demo.vault, period: demo.period, transactions: demo.transactions };
writeFileSync(file, JSON.stringify(dep, null, 2) + "\n");
console.log(`official run: ${demo.vault} ${demo.period} → ${demo.label}`);
