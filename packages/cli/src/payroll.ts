// The payroll actors used by the demo, the measurement and the rejected-payment
// scripts: employer, workers, a company with its vault. All keys are fresh and
// held in memory only. Nothing here prints a salary, a blinding value or a key.
import { randomBytes } from "node:crypto";
import {
  FactoryClient,
  Keypair,
  Rpc,
  TxFailed,
  VaultClient,
  auditorKey,
  buildPayment,
  buildRegistration,
  computeRunFunding,
  confidentialAccount,
  createAgreementTerms,
  offerScVal,
  keypairSigner,
  newAccountKeys,
  opensCommitment,
  pointFrom,
  reviewOffer,
  sc,
  scValToNative,
  type Deployment,
  type Opening,
  type Point,
  type Provers,
  type Sent,
  type Signer,
} from "@payday/core";
import { H, randomScalar, scalarMul, type KeyPair } from "stellar-confidential-token-sdk";
import { Contract, xdr } from "@stellar/stellar-sdk";

export interface Ctx {
  rpc: Rpc;
  dep: Deployment;
  provers: Provers;
  friendbot: string;
  explorer: string;
  log: (line: string) => void;
}

export const txLink = (ctx: Ctx, hash: string) => `${ctx.explorer}/tx/${hash}`;

/** Funds a new account from friendbot, retrying rate limits, server errors and network failures. */
export async function friendbot(ctx: Ctx, kp: Keypair): Promise<void> {
  let last = "";
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const r = await fetch(`${ctx.friendbot}?addr=${kp.publicKey()}`);
      if (r.ok) return await ctx.rpc.waitForAccount(kp.publicKey());
      last = `HTTP ${r.status}: ${(await r.text()).slice(0, 160)}`;
      // An account that already exists was funded by an earlier attempt.
      if (/already funded|createAccountAlreadyExist|op_already_exists/i.test(last)) return await ctx.rpc.waitForAccount(kp.publicKey());
      if (!(r.status === 429 || r.status >= 500)) break;
    } catch (e) {
      last = (e as Error).message;
    }
    await new Promise((res) => setTimeout(res, 1500 * 2 ** (attempt - 1)));
  }
  throw new Error(`Stellar testnet friendbot (${ctx.friendbot}) could not fund an account (${last}). It may be down or rate-limited; try again later.`);
}

export interface Actor {
  kp: Keypair;
  signer: Signer;
  address: string;
}

export function actor(kp = Keypair.random()): Actor {
  return { kp, signer: keypairSigner(kp), address: kp.publicKey() };
}

export interface Company {
  name: string;
  employer: Actor;
  vault: string;
  vc: VaultClient;
  vaultKeys: KeyPair;
  /** The vault's spendable opening, tracked locally and checked against chain before each proof. */
  state: Opening;
  auditorId: number;
  createdTx: string;
}

export interface Worker extends Actor {
  keys: KeyPair;
  registerTx: string;
}

export interface Hire {
  worker: Worker;
  id: number;
  v: bigint;
  rA: bigint;
  cAgreed: Point;
  offerTx: string;
  acceptTx: string;
}

export async function createCompany(ctx: Ctx, name: string, employer?: Actor): Promise<Company> {
  const emp = employer ?? actor();
  if (!employer) await friendbot(ctx, emp.kp);
  const factory = new FactoryClient(ctx.rpc, ctx.dep.contracts.factory);
  const salt = new Uint8Array(randomBytes(32));
  const vault = await factory.vaultAddress(emp.address, salt);
  const vaultKeys = newAccountKeys(ctx.dep.contracts.token); // sk_vault: random root, memory only
  const registration = await buildRegistration(ctx.provers, vaultKeys, vault);
  const companyAuditor = scalarMul(randomScalar(), H); // its secret is discarded: no auditor view in the demo
  const sent = await factory.createCompany(
    emp.signer,
    { employer: emp.address, salt, name, auditorPoint: companyAuditor, registerData: registration },
    { onRetry: (n) => ctx.log(`create_company: another company was created at the same moment; attempt ${n}`) },
  );
  const vc = new VaultClient(ctx.rpc, vault);
  const c = await vc.company();
  return { name, employer: emp, vault, vc, vaultKeys, state: { v: 0n, r: 0n }, auditorId: c.auditor_id, createdTx: sent.hash };
}

export async function newWorker(ctx: Ctx): Promise<Worker> {
  const a = actor();
  await friendbot(ctx, a.kp);
  const keys = newAccountKeys(ctx.dep.contracts.token);
  const data = await buildRegistration(ctx.provers, keys, a.address);
  const op = new Contract(ctx.dep.contracts.token).call("register", sc.addr(a.address), sc.u32(0), sc.bytes(data));
  const sent = await ctx.rpc.send(a.signer, op, "worker register");
  return { ...a, keys, registerTx: sent.hash };
}

/** 0.2: a worker joins a vault with one transaction: own auditor key, token account and join request. */
export async function joinWorker(ctx: Ctx, vault: string, inviteId: Uint8Array): Promise<Worker & { auditorSecret: bigint }> {
  return submitJoin(ctx, await prepareJoin(ctx), vault, inviteId);
}

export type PreparedJoin = Actor & { keys: KeyPair; auditorSecret: bigint; data: Uint8Array };

/** A new worker's account, keys and registration proof, ready to join (no transaction yet). */
export async function prepareJoin(ctx: Ctx): Promise<PreparedJoin> {
  const a = actor();
  await friendbot(ctx, a.kp);
  const keys = newAccountKeys(ctx.dep.contracts.token);
  const auditorSecret = randomScalar();
  return { ...a, keys, auditorSecret, data: await buildRegistration(ctx.provers, keys, a.address) };
}

/** Sends the join. Joins sent one after another never compete for the shared auditor id. */
export async function submitJoin(ctx: Ctx, p: PreparedJoin, vault: string, inviteId: Uint8Array): Promise<Worker & { auditorSecret: bigint }> {
  const sent = await new FactoryClient(ctx.rpc, ctx.dep.contracts.factory).join(p.signer, { worker: p.address, vault, inviteId, auditorPoint: scalarMul(p.auditorSecret, H), registerData: p.data });
  const { data: _d, ...w } = p;
  return { ...w, registerTx: sent.hash };
}

/** Employer offers; the worker reads the offer from chain, opens it, checks it and accepts. */
export async function hire(ctx: Ctx, co: Company, w: Worker, v: bigint, start: number): Promise<Hire> {
  const acct = await confidentialAccount(ctx.rpc, ctx.dep.contracts.token, w.address);
  const terms = createAgreementTerms(v, acct.viewingKey);
  const offer = await ctx.rpc.send(co.employer.signer, co.vc.offerOp(w.address, terms.cAgreed, terms.sealed, start), "offer_agreement");
  const id = Number(scValToNative(offer.returnValue!));

  // Worker side, from chain only.
  const onChain = await co.vc.agreement(id);
  const sealed = await co.vc.sealedTerms(id);
  const cAgreed = pointFrom(onChain.c_agreed);
  const review = reviewOffer(cAgreed, sealed, w.keys.vk);
  if (!review.ok) throw new Error(`worker refused offer ${id}: ${review.reason}`);
  const accept = await ctx.rpc.send(w.signer, co.vc.acceptOp(id, cAgreed), "accept_agreement");
  return { worker: w, id, v: review.v, rA: review.rA, cAgreed, offerTx: offer.hash, acceptTx: accept.hash };
}

/**
 * Every offer in one transaction (one employer approval); then each worker
 * reads its offer from chain, opens it, checks it and accepts, all at once.
 */
export async function hireAll(ctx: Ctx, co: Company, rows: { worker: Worker; v: bigint }[], start: number): Promise<Hire[]> {
  const made = await Promise.all(
    rows.map(async (r) => {
      const acct = await confidentialAccount(ctx.rpc, ctx.dep.contracts.token, r.worker.address);
      return { r, terms: createAgreementTerms(r.v, acct.viewingKey) };
    }),
  );
  const offer = await ctx.rpc.send(co.employer.signer, co.vc.offerAgreementsOp(made.map((m) => offerScVal({ worker: m.r.worker.address, cAgreed: m.terms.cAgreed, sealed: m.terms.sealed, startPeriod: start }))), "offer_agreements");
  const ids = (scValToNative(offer.returnValue!) as number[]).map(Number);
  return Promise.all(
    made.map(async (m, i) => {
      const id = ids[i]!;
      const onChain = await co.vc.agreement(id);
      const sealed = await co.vc.sealedTerms(id);
      const cAgreed = pointFrom(onChain.c_agreed);
      const review = reviewOffer(cAgreed, sealed, m.r.worker.keys.vk);
      if (!review.ok) throw new Error(`worker refused offer ${id}: ${review.reason}`);
      const accept = await ctx.rpc.send(m.r.worker.signer, co.vc.acceptOp(id, cAgreed), "accept_agreement");
      return { worker: m.r.worker, id, v: review.v, rA: review.rA, cAgreed, offerTx: offer.hash, acceptTx: accept.hash };
    }),
  );
}

export async function openRun(ctx: Ctx, co: Company, period: number, payBy: bigint): Promise<Sent> {
  return ctx.rpc.send(co.employer.signer, co.vc.openRunOp(period, payBy), "open_run");
}

/** Mints test dollars from DemoFaucet (capped per call and per address). */
export async function mintTestDollars(ctx: Ctx, to: Actor, amount: bigint): Promise<Sent[]> {
  const perCall = 100_000_0000000n;
  const out: Sent[] = [];
  for (let left = amount; left > 0n; left -= perCall) {
    const n = left > perCall ? perCall : left;
    const op = new Contract(ctx.dep.contracts.underlying).call("mint", sc.addr(to.address), sc.i128(n));
    out.push(await ctx.rpc.send(to.signer, op, "mint test dollars"));
  }
  return out;
}

export async function fundRun(ctx: Ctx, co: Company, period: number, hires: Hire[]): Promise<Sent> {
  const f = computeRunFunding(hires.map((h) => ({ v: h.v, rA: h.rA })));
  const sent = await ctx.rpc.send(co.employer.signer, co.vc.fundRunOp(period, f.total, f.rSum), "fund_run");
  // deposit adds (total, 0) to receiving; merge folds it into spendable.
  co.state = { v: co.state.v + f.total, r: co.state.r };
  return sent;
}

async function assertVaultState(ctx: Ctx, co: Company) {
  const acct = await confidentialAccount(ctx.rpc, ctx.dep.contracts.token, co.vault);
  if (!opensCommitment(co.state, acct.spendable)) {
    throw new Error("local vault balance does not open the on-chain commitment; resync before proving");
  }
  return acct;
}

async function paymentFor(ctx: Ctx, co: Company, h: Hire, amount: bigint) {
  const vaultAcct = await assertVaultState(ctx, co);
  const workerAcct = await confidentialAccount(ctx.rpc, ctx.dep.contracts.token, h.worker.address);
  const [kAudR, kAudS] = await Promise.all([
    auditorKey(ctx.rpc, ctx.dep.contracts.auditors, workerAcct.auditorId),
    auditorKey(ctx.rpc, ctx.dep.contracts.auditors, vaultAcct.auditorId),
  ]);
  return buildPayment(ctx.provers, {
    vaultKeys: co.vaultKeys,
    state: co.state,
    amount,
    rA: h.rA,
    workerPvk: workerAcct.viewingKey,
    auditorRecipient: kAudR,
    auditorSender: kAudS,
  });
}

export async function settle(ctx: Ctx, co: Company, period: number, h: Hire): Promise<Sent> {
  const p = await paymentFor(ctx, co, h, h.v);
  const sent = await ctx.rpc.send(co.employer.signer, co.vc.settleOp(period, h.id, p.transferData, p.delta), "settle");
  co.state = p.next;
  return sent;
}

export interface Rejection {
  /** Error text from simulating the underpayment. */
  simulationError: string;
  simulationCode?: number;
  /** The failed transaction on chain. */
  txHash?: string;
  onChainCode?: number;
  onChainDiagnostic: string;
  resourcesFrom: "valid settle simulation for the same item";
}

/**
 * Submits an underpayment (one unit short, real proof, fresh sigma) so it fails
 * on chain. Simulation would refuse to build it, so the footprint and
 * resources come from simulating a valid payment for the same item, also with
 * its own fresh sigma. Neither payment changes the vault's state.
 */
export async function rejectedPaymentOnChain(ctx: Ctx, co: Company, period: number, h: Hire): Promise<Rejection> {
  const exact = await paymentFor(ctx, co, h, h.v);
  const sim = await ctx.rpc.simulate(co.vc.settleOp(period, h.id, exact.transferData, exact.delta), co.employer.address);
  const data = sim.transactionData.build() as unknown as xdr.SorobanTransactionData;

  const under = await paymentFor(ctx, co, h, h.v - 1n);
  const op = co.vc.settleOp(period, h.id, under.transferData, under.delta);
  let simulationError = "";
  try {
    await ctx.rpc.simulate(op, co.employer.address);
  } catch (e) {
    simulationError = String((e as Error).message);
  }
  const out: Rejection = {
    simulationError: simulationError.split("\n")[0]!.slice(0, 300),
    simulationCode: /Error\(Contract, #(\d+)\)/.exec(simulationError)?.[1] ? Number(/Error\(Contract, #(\d+)\)/.exec(simulationError)![1]) : undefined,
    onChainDiagnostic: "",
    resourcesFrom: "valid settle simulation for the same item",
  };
  try {
    await ctx.rpc.sendPrepared(co.employer.signer, op, data, "underpayment");
    throw new Error("the underpayment was accepted on chain");
  } catch (e) {
    if (!(e instanceof TxFailed) || !e.hash) throw e;
    out.txHash = e.hash;
    out.onChainCode = e.contractError;
    out.onChainDiagnostic =
      e.contractError !== undefined
        ? `Error(Contract, #${e.contractError}) in the transaction's diagnostic events`
        : "generic failure: no contract error code in the transaction's result or diagnostic events";
  }
  return out;
}

export { xdr };
