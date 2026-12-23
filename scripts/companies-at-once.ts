// Creates 5 companies on testnet at the same moment, through the same
// `FactoryClient.createCompany` the CLI and the web app use. The calls share
// the factory's auditor counter, so all but one conflict on the first attempt
// and are retried. Passes iff all 5 vaults exist, each employer has exactly
// the vault it asked for, the auditor ids are distinct, and at least one call
// needed a retry (otherwise the conflict was not exercised).
//
// Writes deployments/testnet-demo.companies-at-once.json. Prints no secret.
// Usage: pnpm run companies:testnet
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { FactoryClient, Rpc, TxFailed, VaultClient, buildRegistration, newAccountKeys } from "@payday/core";
import { destroyProvers, nodeProvers } from "@payday/core/node";
import { actor, friendbot, type Ctx } from "@payday/cli/payroll";
import { H, randomScalar, scalarMul } from "stellar-confidential-token-sdk";
import { NETWORK, ROOT, link, loadDeployment } from "./lib/net.ts";

const N = 5;
const dep = loadDeployment();
const rpc = await new Rpc(NETWORK.rpc).init();
const provers = nodeProvers();
const ctx = { rpc, dep, provers, friendbot: NETWORK.friendbot, explorer: NETWORK.explorer, log: console.log } as Ctx;
const factory = new FactoryClient(rpc, dep.contracts.factory);

const prepared = [];
for (let i = 0; i < N; i++) {
  const emp = actor();
  await friendbot(ctx, emp.kp);
  const salt = new Uint8Array(randomBytes(32));
  const vault = await factory.vaultAddress(emp.address, salt);
  const registerData = await buildRegistration(provers, newAccountKeys(dep.contracts.token), vault);
  prepared.push({ emp, salt, vault, registerData });
}
console.log(`${N} employers ready; submitting ${N} create_company calls at once`);

const started = Date.now();
const results = await Promise.allSettled(
  prepared.map((p, i) =>
    factory.createCompany(
      p.emp.signer,
      { employer: p.emp.address, salt: p.salt, name: `At Once ${i + 1}`, auditorPoint: scalarMul(randomScalar(), H), registerData: p.registerData },
      { onRetry: (n) => console.log(`company ${i + 1}: conflict, attempt ${n}`) },
    ),
  ),
);
const seconds = (Date.now() - started) / 1000;

const rows = [];
for (const [i, r] of results.entries()) {
  const p = prepared[i]!;
  if (r.status === "rejected") {
    const e = r.reason as TxFailed;
    rows.push({ company: i + 1, ok: false, error: String(e.message), ...(e.hash ? { tx: link(e.hash) } : {}) });
    continue;
  }
  const c = await new VaultClient(rpc, p.vault).company();
  rows.push({
    company: i + 1,
    ok: (await factory.isCompany(p.vault)) && c.employer === p.emp.address,
    vault: p.vault,
    auditor_id: c.auditor_id,
    attempts: r.value.attempts,
    tx: link(r.value.hash),
  });
}
const ids = rows.flatMap((r) => ("auditor_id" in r ? [r.auditor_id] : []));
const pass = rows.every((r) => r.ok) && new Set(ids).size === N && rows.some((r) => "attempts" in r && r.attempts! > 1);
const out = { network: "testnet", date: new Date().toISOString(), companies: N, seconds, pass, rows };
writeFileSync(join(ROOT, "deployments/testnet-demo.companies-at-once.json"), JSON.stringify(out, null, 2) + "\n");
console.table(rows.map((r) => ({ company: r.company, ok: r.ok, attempts: "attempts" in r ? r.attempts : "-", auditor_id: "auditor_id" in r ? r.auditor_id : "-", error: "error" in r ? r.error : "" })));
console.log(`${pass ? "PASS" : "FAIL"}: ${rows.filter((r) => r.ok).length} of ${N} companies created in ${seconds.toFixed(0)} s`);
await destroyProvers(provers);
process.exit(pass ? 0 : 1);
