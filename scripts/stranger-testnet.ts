// A payroll on testnet whose vault gets a small private transfer and a deposit from a stranger before funding,
// and another transfer after it: the employer still opens the balance, and everyone is paid exactly.
// Usage: pnpm exec tsx scripts/stranger-testnet.ts
import { Contract } from "@stellar/stellar-sdk";
import { Rpc, auditorKey, confidentialAccount, planUploadScVal, preparePlan, readAccountState, readVaultState, sc, sendPrivately, uploadBatches, verifyRun } from "@payday/core";
import { destroyProvers, nodeProvers } from "@payday/core/node";
import { actor, createCompany, friendbot, fundRun, hireAll, joinWorker, mintTestDollars, newWorker, openRun, type Ctx } from "../packages/cli/src/payroll.ts";
import { NETWORK, link, loadDeployment } from "./lib/net.ts";

const PERIOD = 202701;
const EXTRA = 30_0000000n;
const rpc = await new Rpc(NETWORK.rpc).init();
const dep = loadDeployment("testnet-demo-v02");
const provers = nodeProvers();
const ctx: Ctx = { rpc, dep, provers, friendbot: NETWORK.friendbot, explorer: NETWORK.explorer, log: console.log };
const T = dep.contracts.token;
const need = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`FAILED: ${what}`);
  console.log(`ok: ${what}`);
};
const say = (what: string, hash: string) => console.log(`${what}: ${link(hash)}`);

try {
  const co = await createCompany(ctx, "Stranger Test");
  console.log(`vault ${co.vault}`);
  const invite = new Uint8Array(32).fill(1);
  const workers = [await joinWorker(ctx, co.vault, invite), await joinWorker(ctx, co.vault, invite)];
  const stranger = await newWorker(ctx);
  const deposit = async (to: string, amount: bigint) => rpc.send(stranger.signer, new Contract(T).call("deposit", sc.addr(stranger.address), sc.addr(to), sc.i128(amount)), "deposit");
  await mintTestDollars(ctx, stranger, 1_000_0000000n);
  await deposit(stranger.address, 500_0000000n);
  const sendIn = () => sendPrivately(rpc, provers.transfer, { token: T, auditors: dep.contracts.auditors, account: stranger.address, signer: stranger.signer, keys: stranger.keys, to: co.vault, amount: EXTRA });

  const hires = await hireAll(ctx, co, workers.map((worker, i) => ({ worker, v: BigInt(2_000 + i * 500) * 10_000_000n })), PERIOD);
  const total = hires.reduce((a, h) => a + h.v, 0n);
  say("a stranger's private transfer to the vault, before funding", (await sendIn()).sendTx);
  say("a stranger's deposit to the vault, before funding", (await deposit(co.vault, EXTRA)).hash);

  await openRun(ctx, co, PERIOD, BigInt(Math.floor(Date.now() / 1000) + 200));
  await mintTestDollars(ctx, co.employer, total);
  say("funded", (await fundRun(ctx, co, PERIOD, hires)).hash);
  say("a stranger's private transfer, after funding", (await sendIn()).sendTx);

  const opened = await readVaultState(rpc, T, co.vault, co.vaultKeys.vk);
  need(opened.state.v === total + 2n * EXTRA, "the vault opens with the total and both amounts that were merged");
  need(opened.receiving?.v === EXTRA, "what came after funding waits apart");

  const vacct = await confidentialAccount(rpc, T, co.vault);
  const plan = await preparePlan(provers, {
    vaultKeys: co.vaultKeys,
    state: opened.state,
    auditorSender: await auditorKey(rpc, dep.contracts.auditors, vacct.auditorId),
    items: await Promise.all(hires.map(async (h) => {
      const w = await confidentialAccount(rpc, T, h.worker.address);
      return { agreementId: h.id, amount: h.v, rA: h.rA, workerPvk: w.viewingKey, auditorRecipient: await auditorKey(rpc, dep.contracts.auditors, w.auditorId) };
    })),
  });
  say("payday signed", (await rpc.send(co.employer.signer, co.vc.signPlanOp(PERIOD, plan.payments.map((p) => p.agreementId), plan.payments.map((p) => p.hash)), "sign_plan")).hash);
  const anyone = actor();
  await friendbot(ctx, anyone.kp);
  for (const b of uploadBatches(plan.payments.length)) await rpc.send(anyone.signer, co.vc.uploadPlanOp(b.map((i) => planUploadScVal(i, plan.payments[i]!))), "upload_plan");
  await rpc.send(anyone.signer, co.vc.checkPlanOp(plan.payments.length), "check_plan");
  const payBy = Number((await co.vc.plan())!.pay_by);
  while (Date.now() / 1000 < payBy + 6) await new Promise((r) => setTimeout(r, 1000));
  say("paid by an unrelated account", (await rpc.send(anyone.signer, co.vc.payPlanOp(plan.payments.length), "pay_plan")).hash);

  for (const h of hires) need((await readAccountState(rpc, T, h.worker.address, h.worker.keys)).total === h.v, `worker of agreement ${h.id} got exactly the signed salary`);
  const after = await readVaultState(rpc, T, co.vault, co.vaultKeys.vk, opened, [plan.end]);
  need(after.state.v === 2n * EXTRA && after.receiving?.v === EXTRA, "only the stranger's money is left in the vault");
  const r = await verifyRun(rpc, dep, co.vault, PERIOD);
  need(r.label === "VERIFIED", `pnpm verify ${co.vault} ${PERIOD}: ${r.label}`);
} finally {
  await destroyProvers(provers);
}
