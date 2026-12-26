// Workers join the same company at the same moment: every proof is made
// first, then every join is simulated and sent together, so they compete for
// the same next auditor id. FactoryClient.join retries the ones that lose.
// Usage: pnpm exec tsx scripts/join-race.ts [--workers 5] [--rounds 3] [--deployment <file>]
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
const arg = (n: string, d: number) => (process.argv.includes(n) ? Number(process.argv[process.argv.indexOf(n) + 1]) : d);
const N = arg("--workers", 2);
const ROUNDS = arg("--rounds", 1);
const ctx: Ctx = { rpc, dep, provers, friendbot: NETWORK.friendbot, explorer: NETWORK.explorer, log };
let failures = 0;
try {
  for (let round = 1; round <= ROUNDS; round++) {
    log(`round ${round} of ${ROUNDS}: ${N} workers join at once`);
    const co = await createCompany(ctx, "Join race test");
    const factory = new FactoryClient(rpc, dep.contracts.factory);
    const invite = new Uint8Array(randomBytes(32));
    const ws = await Promise.all(Array.from({ length: N }, async () => {
      const kp = Keypair.random();
      await friendbot(ctx, kp);
      const keys = newAccountKeys(dep.contracts.token);
      return { kp, keys, auditor: randomScalar(), reg: await buildRegistration(provers, keys, kp.publicKey()) };
    }));
    log(`  all ${N} proofs ready; next auditor id ${await factory.nextAuditorId()}; sending every join now`);
    const results = await Promise.allSettled(ws.map((w, i) => factory.join(keypairSigner(w.kp), { worker: w.kp.publicKey(), vault: co.vault, inviteId: invite, auditorPoint: scalarMul(w.auditor, H), registerData: w.reg }, { onRetry: (n) => log(`  worker ${i + 1}: lost the id to another join; attempt ${n}`) })));
    for (const [i, r] of results.entries()) {
      if (r.status === "fulfilled") log(`  worker ${i + 1} joined on attempt ${r.value.attempts}: ${link(r.value.hash)}, auditor id ${await factory.auditorOf(ws[i]!.kp.publicKey())}`);
      else {
        failures++;
        log(`  worker ${i + 1} FAILED: ${String((r.reason as Error).message).slice(0, 600)}`);
        const h = (r.reason as { hash?: string }).hash;
        if (h && process.argv.includes("--diag")) {
          const r = await rpc.rawGetTransaction(h);
          const evs = ((r?.diagnosticEventsJson ?? []) as { event: { body: { v0: { topics: unknown; data: unknown } } } }[]).map((e) => `${JSON.stringify(e.event.body.v0.topics)} ${JSON.stringify(e.event.body.v0.data).slice(0, 240)}`);
          log(`    ${h}: ${evs.filter((x) => /error|log|exceed|footprint/i.test(x) && !/core_metrics/.test(x)).slice(-4).join("\n    ")}`);
        }
      }
    }
    const joins = await co.vc.joins(invite);
    log(`  join requests stored: ${joins.length} of ${N}`);
  }
  log(failures ? `${failures} joins failed` : `every join succeeded in ${ROUNDS} round(s)`);
  if (failures) process.exitCode = 1;
} finally {
  await destroyProvers(provers);
}
