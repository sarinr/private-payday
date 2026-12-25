// v0.2 on testnet with real proofs, for N workers (default 5):
//   workers join through the factory with their own auditor keys (one
//   approval each), the employer sends every offer in one transaction, the
//   run is funded, the employer prepares and signs the plan, then an
//   unrelated fee account uploads, checks and, on payday, pays it.
// With --extras it also checks the auditor boundary (the company auditor
// reads every salary, not a worker's private send), a private send between
// two workers and a withdrawal after it.
// Prints transaction links and measured fees; never a salary or a key.
// Usage: pnpm exec tsx scripts/v02-testnet.ts [--workers 5] [--extras] [--deployment <file>]
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Contract } from "@stellar/stellar-sdk";
import { H, randomScalar, scalarMul } from "stellar-confidential-token-sdk";
import {
  FactoryClient,
  Keypair,
  Rpc,
  VaultClient,
  auditorKey,
  buildRegistration,
  computeRunFunding,
  confidentialAccount,
  createAgreementTerms,
  decryptForAuditor,
  fetchContractEvents,
  keypairSigner,
  newAccountKeys,
  offerScVal,
  openSealedTerms,
  planUploadScVal,
  pointFrom,
  preparePlan,
  sc,
  scValToNative,
  sendPrivately,
  uploadBatches,
  withdrawToSelf,
  type Sent,
} from "@payday/core";
import { destroyProvers, nodeProvers } from "@payday/core/node";
import { NETWORK, ROOT, link, loadDeployment } from "./lib/net.ts";

const arg = (n: string, d: string) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1]! : d);
const N = Number(arg("workers", "5"));
const EXTRAS = process.argv.includes("--extras");
if (process.argv.includes("--deployment")) process.env.PAYDAY_DEPLOYMENT = arg("deployment", "");
const dep = loadDeployment("testnet-v02-test");
const t0 = Date.now();
const log = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${s}`);
const rpc = await new Rpc(NETWORK.rpc).init();
const provers = nodeProvers();
const factory = new FactoryClient(rpc, dep.contracts.factory);
const T = dep.contracts.token;
const PERIOD = 202612;
const rows: Record<string, unknown>[] = [];

async function fund(kp: Keypair) {
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`${NETWORK.friendbot}?addr=${kp.publicKey()}`);
    if (r.ok || /already/.test(await r.text())) return rpc.waitForAccount(kp.publicKey());
    await new Promise((res) => setTimeout(res, 2000 * (i + 1)));
  }
  throw new Error("friendbot failed");
}
const actor = () => {
  const kp = Keypair.random();
  return { kp, address: kp.publicKey(), signer: keypairSigner(kp) };
};
async function measure(step: string, s: Sent, extra: Record<string, unknown> = {}) {
  const m = await rpc.coreMetrics(s.hash);
  const row = { step, tx: link(s.hash), fee_xlm: Number(s.feeCharged) / 1e7, cpu: m.metrics.cpu_insn, mem: m.metrics.mem_byte, envelope: s.envelopeBytes, write_bytes: m.metrics.write_byte, ...extra };
  rows.push(row);
  log(`${step}: ${link(s.hash)} fee ${row.fee_xlm.toFixed(4)} XLM, cpu ${row.cpu}, envelope ${row.envelope} B${Object.keys(extra).length ? " " + JSON.stringify(extra) : ""}`);
  return s;
}

try {
  log(`deployment ${dep.profile}: factory ${dep.contracts.factory}; ${N} workers`);
  // Employer and company, with a kept company auditor secret.
  const emp = actor();
  await fund(emp.kp);
  const salt = new Uint8Array(randomBytes(32));
  const vault = await factory.vaultAddress(emp.address, salt);
  const vaultKeys = newAccountKeys(T);
  const companyAuditorSecret = randomScalar();
  const created = await factory.createCompany(emp.signer, {
    employer: emp.address,
    salt,
    name: `v0.2 test, ${N} workers`,
    auditorPoint: scalarMul(companyAuditorSecret, H),
    registerData: await buildRegistration(provers, vaultKeys, vault),
  });
  await measure("create_company", created);
  const vc = new VaultClient(rpc, vault);
  const checks = await vc.checks();
  log(`vault ${vault}; checks set by the factory: verifier ${checks.verifier === dep.contracts.verifier ? "= token's" : "DIFFERENT"}`);

  // Workers join with one approval each: own auditor key + token account + join request.
  // An invite keeps at most 5 join requests: a new invite id for every five workers.
  let invite = new Uint8Array(randomBytes(32));
  const workers: { a: ReturnType<typeof actor>; keys: ReturnType<typeof newAccountKeys>; auditorSecret: bigint; auditorId: number }[] = [];
  const joinOne = async (i: number) => {
    const a = actor();
    await fund(a.kp);
    const keys = newAccountKeys(T);
    const auditorSecret = randomScalar();
    const reg = await buildRegistration(provers, keys, a.address);
    const s = await factory.join(a.signer, { worker: a.address, vault, inviteId: invite, auditorPoint: scalarMul(auditorSecret, H), registerData: reg }, { onRetry: (n) => log(`  join ${i + 1}: another join took the id first; attempt ${n}`) });
    const auditorId = Number(scValToNative(s.returnValue!));
    return { a, keys, auditorSecret, auditorId, s };
  };
  // The first two workers join at the same moment (they compete for the next auditor id).
  const pair = await Promise.all([joinOne(0), ...(N > 1 ? [joinOne(1)] : [])]);
  for (const [i, w] of pair.entries()) {
    await measure(`join (worker ${i + 1}, at the same time as the other${w.s.attempts > 1 ? `, attempt ${w.s.attempts}` : ""})`, w.s, { auditor_id: w.auditorId });
    workers.push(w);
  }
  for (let i = pair.length; i < N; i++) {
    if (i % 5 === 0) invite = new Uint8Array(randomBytes(32));
    const w = await joinOne(i);
    if (i === N - 1) await measure(`join (worker ${i + 1})`, w.s, { auditor_id: w.auditorId });
    workers.push(w);
    if (i >= 5 && (i + 1) % 5 === 0) log(`  ${i + 1} joined`);
  }
  const joins = await vc.joins(invite);
  log(`join requests stored for the invite: ${joins.length} (capped at 5)`);

  // Every offer in one transaction.
  const terms = await Promise.all(
    workers.map(async (w, i) => {
      const acct = await confidentialAccount(rpc, T, w.a.address);
      return { w, v: (1_000n + BigInt(i) * 7n + BigInt(Math.floor(Math.random() * 90))) * 10_000_000n, acct };
    }),
  );
  const made = terms.map((t) => ({ t, terms: createAgreementTerms(t.v, t.acct.viewingKey) }));
  const offers = made.map((m) => offerScVal({ worker: m.t.w.a.address, cAgreed: m.terms.cAgreed, sealed: m.terms.sealed, startPeriod: PERIOD }));
  const off = await rpc.send(emp.signer, vc.offerAgreementsOp(offers), "offer_agreements");
  const ids = (scValToNative(off.returnValue!) as number[]).map(Number);
  await measure(`offer_agreements (${N} offers in one transaction)`, off);
  // Workers read their offer from chain and sign.
  const hires = [];
  for (const [i, m] of made.entries()) {
    const id = ids[i]!;
    const opened = openSealedTerms(await vc.sealedTerms(id), m.t.w.keys.vk);
    if (opened.v !== m.t.v) throw new Error("worker could not open the offer");
    const s = await rpc.send(m.t.w.a.signer, vc.acceptOp(id, m.terms.cAgreed), "accept");
    if (i === 0) await measure("accept_agreement", s);
    hires.push({ ...m.t, id, rA: m.terms.rA, cAgreed: m.terms.cAgreed });
  }

  // Run with a short payday, funded with test dollars.
  const payBy = BigInt(Math.floor(Date.now() / 1000) + 240 + N * 25);
  await measure("open_run", await rpc.send(emp.signer, vc.openRunOp(PERIOD, payBy), "open_run"));
  const f = computeRunFunding(hires.map((h) => ({ v: h.v, rA: h.rA })));
  for (let left = f.total; left > 0n; left -= 100_000_0000000n) {
    const n = left > 100_000_0000000n ? 100_000_0000000n : left;
    await rpc.send(emp.signer, new Contract(dep.contracts.underlying).call("mint", sc.addr(emp.address), sc.i128(n)), "mint");
  }
  await measure("fund_run", await rpc.send(emp.signer, vc.fundRunOp(PERIOD, f.total, f.rSum), "fund_run"));

  // Prepare the plan offline from the vault's balance, then sign once.
  const vacct = await confidentialAccount(rpc, T, vault);
  const kAudS = await auditorKey(rpc, dep.contracts.auditors, vacct.auditorId);
  const tp = Date.now();
  const plan = await preparePlan(provers, {
    vaultKeys,
    state: { v: f.total, r: 0n },
    auditorSender: kAudS,
    items: await Promise.all(
      hires.map(async (h) => ({
        agreementId: h.id,
        amount: h.v,
        rA: h.rA,
        workerPvk: h.acct.viewingKey,
        auditorRecipient: await auditorKey(rpc, dep.contracts.auditors, h.acct.auditorId),
      })),
    ),
  });
  log(`prepared ${N} payments in ${((Date.now() - tp) / 1000).toFixed(1)} s; transfer_data ${plan.payments[0]!.transferData.length} B each`);
  await measure(
    "sign_plan (employer, once)",
    await rpc.send(emp.signer, vc.signPlanOp(PERIOD, plan.payments.map((p) => p.agreementId), plan.payments.map((p) => p.hash)), "sign_plan"),
  );

  // From here the employer and vault keys are not used: an unrelated fee account does the rest.
  const fee = actor();
  await fund(fee.kp);
  log(`fee account ${fee.address}: not the employer, not a worker`);
  for (const b of uploadBatches(N, Number(process.env.UPLOAD_PER ?? 8))) {
    await measure(`upload_plan (${b.length})`, await rpc.send(fee.signer, vc.uploadPlanOp(b.map((i) => planUploadScVal(i, plan.payments[i]!))), "upload_plan"));
  }
  let checked = 0;
  while (checked < N) {
    const n = Math.min(3, N - checked);
    const s = await rpc.send(fee.signer, vc.checkPlanOp(n), "check_plan");
    checked = Number(scValToNative(s.returnValue!));
    await measure(`check_plan (${n}, to #${checked})`, s);
  }
  const armed = await vc.plan();
  log(`plan armed: ${armed && armed.armed_at > 0n}, pay_by ${new Date(Number(armed!.pay_by) * 1000).toISOString()}`);
  try {
    await rpc.simulate(vc.payPlanOp(1), fee.address);
    log("pay before payday: SIMULATION OK (unexpected)");
  } catch (e) {
    log(`pay before payday: refused, ${/#31/.test(String((e as Error).message)) ? "BeforePayday (#31)" : String((e as Error).message).slice(0, 80)}`);
  }
  const wait = Number(payBy) - Math.floor(Date.now() / 1000) + 6;
  if (wait > 0) {
    log(`waiting ${wait} s for payday`);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
  let paid = 0;
  while (paid < N) {
    const n = Math.min(3, N - paid);
    const s = await rpc.send(fee.signer, vc.payPlanOp(n), "pay_plan");
    paid = Number(scValToNative(s.returnValue!));
    await measure(`pay_plan (${n}, to #${paid})`, s);
  }
  const run = await vc.run(PERIOD);
  log(`run status ${run.status} (3 = Settled), ${run.settled}/${run.roster_len}; plan left: ${(await vc.plan()) === null ? "none" : "still there"}`);

  if (EXTRAS) {
    const events = await fetchContractEvents(rpc, [T]);
    // The company auditor reads every salary the vault paid.
    const rowsA = decryptForAuditor(events, vault, T, companyAuditorSecret);
    const ok = hires.every((h) => rowsA.some((r) => r.to === h.w.a.address && r.amount === h.v));
    log(`company auditor reads every salary: ${ok ? "yes" : "NO"} (${rowsA.length} payments)`);
    // Worker 1 sends privately to worker 2.
    const w1 = workers[0]!;
    const w2 = workers[1]!;
    const amount = 123_0000000n;
    const sent = await sendPrivately(rpc, provers.transfer, { token: T, auditors: dep.contracts.auditors, account: w1.a.address, signer: w1.a.signer, keys: w1.keys, to: w2.a.address, amount });
    if (sent.mergeTx) log(`worker 1 merge: ${link(sent.mergeTx)}`);
    log(`worker 1 private send to worker 2: ${link(sent.sendTx)}`);
    const ev2 = await fetchContractEvents(rpc, [T]);
    const sendEv = ev2.filter((e) => e.txHash === sent.sendTx);
    const asCompany = decryptForAuditor(sendEv, w1.a.address, T, companyAuditorSecret);
    const asOwn = decryptForAuditor(sendEv, w1.a.address, T, w1.auditorSecret);
    log(`company auditor on the private send: ${asCompany.length && asCompany[0]!.amount === amount ? "READS IT (bad)" : "cannot read the amount"}`);
    log(`worker 1's own auditor key on the send: ${asOwn.length && asOwn[0]!.amount === amount ? "reads it" : "NO"}`);
    // Worker 2 withdraws after a salary and a received send.
    const wd = await withdrawToSelf(rpc, provers.withdraw!, { token: T, auditors: dep.contracts.auditors, account: w2.a.address, signer: w2.a.signer, keys: w2.keys, amount: 50_0000000n });
    log(`worker 2 withdraws 50 after a salary and a send: ${wd.mergeTx ? `merge ${link(wd.mergeTx)}, ` : ""}withdraw ${link(wd.withdrawTx)}`);
  }

  mkdirSync(join(ROOT, ".runs"), { recursive: true });
  writeFileSync(join(ROOT, `.runs/v02-testnet-${N}.json`), JSON.stringify({ vault, period: PERIOD, workers: N, rows }, null, 1));
  const total = rows.reduce((a, r) => a + (r.fee_xlm as number), 0);
  log(`vault ${vault}; measured transactions ${rows.length}, their fees ${total.toFixed(4)} XLM`);
  void pointFrom;
} finally {
  await destroyProvers(provers);
}
