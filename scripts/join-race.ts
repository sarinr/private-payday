// Two workers join the same company at the same moment: both proofs are made
// first, then both joins are simulated and sent together, so they compete for
// the same next auditor id. FactoryClient.join retries the one that loses.
// Usage: pnpm exec tsx scripts/join-race.ts [--deployment <file>]
import { randomBytes } from "node:crypto";
import { H, randomScalar, scalarMul } from "stellar-confidential-token-sdk";
import { FactoryClient, Keypair, Rpc, buildRegistration, keypairSigner, newAccountKeys } from "@payday/core";
import { destroyProvers, nodeProvers } from "@payday/core/node";
import { createCompany, friendbot, type Ctx } from "@payday/cli/payroll";
import { NETWORK, link, loadDeployment } from "./lib/net.ts";

if (process.argv.includes("--deployment")) process.env.PAYDAY_DEPLOYMENT = process.argv[process.argv.indexOf("--deployment") + 1];
const dep = loadDeployment("testnet-demo-v02");
const rpc = await new Rpc(NETWORK.rpc).init();
const provers = nodeProvers();
const log = (s: string) => console.log(s);
const ctx: Ctx = { rpc, dep, provers, friendbot: NETWORK.friendbot, explorer: NETWORK.explorer, log };
try {
  const co = await createCompany(ctx, "Join race test");
  const factory = new FactoryClient(rpc, dep.contracts.factory);
  const invite = new Uint8Array(randomBytes(32));
  const ws = await Promise.all([0, 1].map(async () => {
    const kp = Keypair.random();
    await friendbot(ctx, kp);
    const keys = newAccountKeys(dep.contracts.token);
    return { kp, keys, auditor: randomScalar(), reg: await buildRegistration(provers, keys, kp.publicKey()) };
  }));
  log(`both proofs ready; next auditor id ${await factory.nextAuditorId()}; sending both joins now`);
  const results = await Promise.all(ws.map((w, i) => factory.join(keypairSigner(w.kp), { worker: w.kp.publicKey(), vault: co.vault, inviteId: invite, auditorPoint: scalarMul(w.auditor, H), registerData: w.reg }, { onRetry: (n) => log(`worker ${i + 1}: lost the id to the other join; attempt ${n}`) })));
  for (const [i, r] of results.entries()) log(`worker ${i + 1} joined on attempt ${r.attempts}: ${link(r.hash)}, auditor id ${await factory.auditorOf(ws[i]!.kp.publicKey())}`);
  const joins = await co.vc.joins(invite);
  log(`join requests stored: ${joins.length}; ${results.some((r) => r.attempts > 1) ? "a conflict happened and was retried" : "no conflict happened this time"}`);
} finally {
  await destroyProvers(provers);
}
