// Payroll actions for the 0.2 app, the same for temporary accounts and
// wallets. Only steps that need a person's permission are signed by that
// person; uploading, checking, delivering, funding from balance and paying
// use the page's fee account. Nothing here logs a salary, a blinding value or a key.
import { Contract, Keypair } from "@stellar/stellar-sdk";
import {
  FactoryClient,
  VaultClient,
  auditorKey,
  buildRegistration,
  computeRunFunding,
  confidentialAccount,
  createAgreementTerms,
  fetchRunEvents,
  hex,
  keypairSigner,
  newAccountKeys,
  offerScVal,
  opensCommitment,
  planUploadScVal,
  pointFrom,
  preparePlan,
  recoverVaultState,
  reviewOffer,
  sc,
  scValToNative,
  toBytes32,
  uploadBatches,
  type Opening,
  type PlanPayment,
  type Rpc,
  type Signer,
} from "@payday/core";
import { H, randomScalar, scalarMul, type KeyPair } from "stellar-confidential-token-sdk";
import { NEW, NEW_CIRCLE } from "../config.ts";
import { fundWithFriendbot } from "./cheat.ts";
import { workerProvers } from "../prover/client.ts";
import { getBook, logActivity, setBook, updateBook, type Book, type Member, type TempWorker } from "./book.ts";
import type { WalletKeys } from "./keys.ts";

/** The deployment of the payroll this tab works on (test dollars or Circle testnet USDC). */
export function dep() {
  const f = getBook()?.factory;
  return f && NEW_CIRCLE && f === NEW_CIRCLE.contracts.factory ? NEW_CIRCLE : NEW;
}
export const C = () => dep().contracts;
/** The unit of the payroll this tab works on. */
export const unit = () => dep().underlying_asset?.symbol ?? "PTD";
const big = (h: string) => BigInt("0x" + h);
const hex32 = (x: bigint) => hex(toBytes32(x));
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const PERIOD_NOW = (() => {
  const d = new Date();
  return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1;
})();

/** Who signs a step: a temporary keypair, or the connected wallet. */
export interface Who {
  address: string;
  signer: Signer;
  /** For the Activity list: "you", "Worker 2", "this page's fee account". */
  label: string;
}

export const tempWho = (secret: string, label: string): Who => {
  const kp = Keypair.fromSecret(secret);
  return { address: kp.publicKey(), signer: keypairSigner(kp), label };
};

/** Keys of the employer's vault and company auditor (from the book, or the wallet). */
export interface EmployerKeys {
  vault(vault: string): Promise<KeyPair>;
  companyAuditor(vault: string): Promise<bigint>;
}

export const tempEmployerKeys = (b: Book): EmployerKeys => ({
  vault: async () => newAccountKeys(C().token, big(b.company!.vaultRoot!)),
  companyAuditor: async () => big(b.company!.auditorSecret!),
});

export const walletEmployerKeys = (k: WalletKeys): EmployerKeys => ({ vault: (v) => k.vault(v), companyAuditor: (v) => k.companyAuditor(v) });

// ---- setup ---------------------------------------------------------------

/** A new temporary payroll: employer, `n` workers and a fee account, funded by friendbot. */
export async function newTempBook(rpc: Rpc, task: Book["task"], n: number, onStep: (s: string) => void, usdc = false): Promise<void> {
  const employer = Keypair.random();
  const fee = Keypair.random();
  const workers = Array.from({ length: n }, () => Keypair.random());
  onStep("Getting test XLM for the temporary accounts…");
  await Promise.all([employer, fee, ...workers].map((k) => fundWithFriendbot(rpc, k.publicKey())));
  setBook({
    version: 2,
    mode: "temp",
    task,
    factory: (usdc ? NEW_CIRCLE! : NEW).contracts.factory,
    employer: { address: employer.publicKey(), secret: employer.secret() },
    fee: { address: fee.publicKey(), secret: fee.secret() },
    workers: workers.map((k) => ({ address: k.publicKey(), secret: k.secret(), root: hex32(randomScalar()), auditor: hex32(randomScalar()), joined: false })),
    team: workers.map((_, i) => ({ name: `Worker ${i + 1}` })),
    activity: [],
  });
}

/** The fee account for a wallet payroll: a temporary account that pays fees only. */
export async function ensureFeeAccount(rpc: Rpc): Promise<Who> {
  const b = getBook()!;
  if (!b.fee) {
    const k = Keypair.random();
    await fundWithFriendbot(rpc, k.publicKey());
    updateBook((x) => {
      x.fee = { address: k.publicKey(), secret: k.secret() };
    });
  }
  return tempWho(getBook()!.fee!.secret!, "this page's fee account");
}

/** Creates the company. Wallet employers use a salt from their keys, so the vault can be found again. */
export async function createCompany(rpc: Rpc, who: Who, name: string, keys: { salt: Uint8Array; vaultKeys?: (v: string) => Promise<KeyPair>; auditor?: (v: string) => Promise<bigint> }): Promise<string> {
  const factory = new FactoryClient(rpc, C().factory);
  const vault = await factory.vaultAddress(who.address, keys.salt);
  const vaultRoot = keys.vaultKeys ? undefined : randomScalar();
  const auditorSecret = keys.auditor ? await keys.auditor(vault) : randomScalar();
  const vk = keys.vaultKeys ? await keys.vaultKeys(vault) : newAccountKeys(C().token, vaultRoot!);
  const registration = await buildRegistration(workerProvers, vk, vault);
  const sent = await factory.createCompany(who.signer, { employer: who.address, salt: keys.salt, name, auditorPoint: scalarMul(auditorSecret, H), registerData: registration });
  const company = await new VaultClient(rpc, vault).company();
  updateBook((b) => {
    b.company = { name, vault, auditorId: company.auditor_id, createdTx: sent.hash, ...(vaultRoot ? { vaultRoot: hex32(vaultRoot), auditorSecret: hex32(auditorSecret) } : {}) };
  });
  logActivity("Company created", who.label, sent.hash);
  return vault;
}

/** The deterministic salt of a wallet employer's first company. */
export async function findWalletCompany(rpc: Rpc, employer: string, keys: WalletKeys): Promise<{ vault: string; salt: Uint8Array } | null> {
  const factory = new FactoryClient(rpc, C().factory);
  const salt = await keys.companySalt(0);
  const vault = await factory.vaultAddress(employer, salt);
  return (await factory.isCompany(vault)) ? { vault, salt } : null;
}

// ---- joining -------------------------------------------------------------

/** A worker joins with one approval: own auditor key, token account, join request. */
export async function joinVault(rpc: Rpc, who: Who, keys: KeyPair, auditorSecret: bigint, vault: string, inviteId: Uint8Array, factory = C().factory): Promise<string> {
  const reg = await buildRegistration(workerProvers, keys, who.address);
  // Retries when someone else took the next auditor id at the same moment.
  const sent = await new FactoryClient(rpc, factory).join(who.signer, { worker: who.address, vault, inviteId, auditorPoint: scalarMul(auditorSecret, H), registerData: reg });
  return sent.hash;
}

/** Temporary workers join the temporary company. */
export async function joinTempWorkers(rpc: Rpc, onStep: (s: string) => void): Promise<void> {
  const b = getBook()!;
  const vault = b.company!.vault;
  const invite = crypto.getRandomValues(new Uint8Array(32));
  for (const [i, w] of b.workers.entries()) {
    if (w.joined) continue;
    onStep(`Worker ${i + 1} joins (one approval)…`);
    const already = await confidentialAccount(rpc, C().token, w.address).then(() => true, () => false);
    if (!already) {
      const hash = await joinVault(rpc, tempWho(w.secret!, `Worker ${i + 1}`), newAccountKeys(C().token, big(w.root)), big(w.auditor), vault, invite);
      logActivity(`Worker ${i + 1} joined`, `Worker ${i + 1}`, hash);
    }
    updateBook((x) => {
      x.workers[i]!.joined = true;
      x.team[i]!.worker = w.address;
    });
  }
}

// ---- offers --------------------------------------------------------------

/** Sends every offer that is ready in one transaction (one approval). */
export async function sendOffers(rpc: Rpc, who: Who, rows: { index: number; worker: string; v: bigint }[], start = PERIOD_NOW, rAFor?: (worker: string) => Promise<bigint>): Promise<number[]> {
  const b = getBook()!;
  const vc = new VaultClient(rpc, b.company!.vault);
  const made = await Promise.all(
    rows.map(async (r) => {
      const acct = await confidentialAccount(rpc, C().token, r.worker);
      const rA = rAFor ? await rAFor(r.worker) : undefined;
      return { r, terms: createAgreementTerms(r.v, acct.viewingKey, rA ? { rA, e: randomScalar(), nonce: randomScalar() } : undefined) };
    }),
  );
  const sent = await rpc.send(who.signer, vc.offerAgreementsOp(made.map((m) => offerScVal({ worker: m.r.worker, cAgreed: m.terms.cAgreed, sealed: m.terms.sealed, startPeriod: start }))), "offer_agreements");
  const ids = (scValToNative(sent.returnValue!) as number[]).map(Number);
  updateBook((x) => {
    made.forEach((m, i) => {
      const t = x.team[m.r.index]!;
      t.agreementId = ids[i];
      t.v = m.r.v.toString();
      t.rA = hex32(m.terms.rA);
    });
  });
  logActivity(rows.length === 1 ? "Offer sent" : `${rows.length} offers sent`, who.label, sent.hash);
  return ids;
}

export interface OfferView {
  id: number;
  status: number;
  start: number;
  v?: bigint;
  rA?: bigint;
  ok: boolean;
  reason?: string;
}

/** The worker's offers in a vault, opened with their viewing key. */
export async function workerOffers(rpc: Rpc, vault: string, worker: string, keys: KeyPair): Promise<OfferView[]> {
  const vc = new VaultClient(rpc, vault);
  const out: OfferView[] = [];
  const ids = new Set<number>(await vc.liveAgreements());
  for (const m of getBook()?.team ?? []) if (m.agreementId) ids.add(m.agreementId);
  for (const id of [...ids].sort((a, b) => a - b)) {
    const a = await vc.agreement(id).catch(() => null);
    if (!a || a.worker !== worker) continue;
    const review = reviewOffer(pointFrom(a.c_agreed), await vc.sealedTerms(id), keys.vk);
    out.push({ id, status: a.status, start: a.start_period, v: review.ok ? review.v : undefined, rA: review.ok ? review.rA : undefined, ok: review.ok, reason: review.ok ? undefined : review.reason });
  }
  return out;
}

export async function signOffer(rpc: Rpc, who: Who, vault: string, keys: KeyPair, id: number): Promise<string> {
  const vc = new VaultClient(rpc, vault);
  const a = await vc.agreement(id);
  const review = reviewOffer(pointFrom(a.c_agreed), await vc.sealedTerms(id), keys.vk);
  if (!review.ok) throw new Error(`refusing to sign: ${review.reason}`);
  const sent = await rpc.send(who.signer, vc.acceptOp(id, pointFrom(a.c_agreed)), "accept_agreement");
  logActivity(`${who.label === "you" ? "You" : who.label} signed`, who.label, sent.hash);
  return sent.hash;
}

export async function declineOfferAs(rpc: Rpc, who: Who, vault: string, id: number): Promise<string> {
  const sent = await rpc.send(who.signer, new VaultClient(rpc, vault).declineOp(id), "decline_agreement");
  logActivity(`${who.label} declined`, who.label, sent.hash);
  return sent.hash;
}

// ---- money ---------------------------------------------------------------

/** The roster's funding from the book: every roster item must have a known salary. */
export async function runFunding(rpc: Rpc, period: number) {
  const b = getBook()!;
  const items = await new VaultClient(rpc, b.company!.vault).items(period);
  const terms = items.map((it) => {
    const m = b.team.find((x) => x.agreementId === it.agreement_id);
    if (!m?.v || !m.rA) throw new Error(`the salary for agreement ${it.agreement_id} is not known in this browser`);
    return { v: BigInt(m.v), rA: big(m.rA) };
  });
  return computeRunFunding(terms);
}

/** Opens the month's run with its payday (one approval). */
export async function openRun(rpc: Rpc, who: Who, period: number, payBy: number): Promise<void> {
  const b = getBook()!;
  const vc = new VaultClient(rpc, b.company!.vault);
  const run = await vc.run(period).catch(() => null);
  if (!run || run.status === 1) {
    const sent = await rpc.send(who.signer, vc.openRunOp(period, BigInt(payBy)), "open_run");
    logActivity("Payroll month opened", who.label, sent.hash);
  }
  updateBook((x) => {
    x.period = period;
    x.payBy = payBy;
  });
}

/** Locks the money from the employer's Stellar balance (test dollars minted first). */
export async function lockFromStellar(rpc: Rpc, who: Who, period: number, mintTestDollars: boolean, onStep: (s: string) => void): Promise<void> {
  const b = getBook()!;
  const vc = new VaultClient(rpc, b.company!.vault);
  const f = await runFunding(rpc, period);
  if (mintTestDollars) {
    onStep("Getting test dollars from the demo faucet…");
    for (let left = f.total; left > 0n; left -= 100_000_0000000n) {
      const n = left > 100_000_0000000n ? 100_000_0000000n : left;
      await rpc.send(who.signer, new Contract(C().underlying).call("mint", sc.addr(who.address), sc.i128(n)), "mint test dollars");
    }
  }
  onStep("Locking exactly the sum of the hidden salaries…");
  const sent = await rpc.send(who.signer, vc.fundRunOp(period, f.total, f.rSum), "fund_run");
  updateBook((x) => {
    x.funding = { source: "stellar" };
  });
  logActivity("Money locked", who.label, sent.hash);
}

/** Commits the total for funding from the vault's balance (cross-chain). One approval. */
export async function commitFunding(rpc: Rpc, who: Who, period: number): Promise<bigint> {
  const vc = new VaultClient(rpc, getBook()!.company!.vault);
  const f = await runFunding(rpc, period);
  const existing = await vc.commitment(period);
  if (!existing || existing.total !== f.total) {
    const sent = await rpc.send(who.signer, vc.commitFundingOp(period, f.total, f.rSum), "commit_funding");
    logActivity("Total committed", who.label, sent.hash);
  }
  return f.total;
}

/** Anyone: funds the committed run once the money has arrived. */
export async function fundFromBalance(rpc: Rpc, fee: Who, period: number): Promise<string> {
  const vc = new VaultClient(rpc, getBook()!.company!.vault);
  const sent = await rpc.send(fee.signer, vc.fundFromBalanceOp(period), "fund_from_balance");
  logActivity("Money locked from the arrived USDC", fee.label, sent.hash);
  return sent.hash;
}

// ---- payday --------------------------------------------------------------

/** The vault's spendable opening, rebuilt from chain and checked. */
async function vaultState(rpc: Rpc, vault: string, vk: KeyPair): Promise<Opening> {
  const acct = await confidentialAccount(rpc, C().token, vault);
  const st = recoverVaultState(await fetchRunEvents(rpc, vault, C().token), C().token, vault, vk.vk);
  if (!opensCommitment(st, acct.spendable)) throw new Error("the vault balance on chain does not match what this browser can rebuild (Stellar RPC keeps about 7 days of events)");
  return st;
}

/** Prepares every payment in the browser and signs the plan once (one approval). */
export async function prepareAndSign(rpc: Rpc, who: Who, keys: EmployerKeys, period: number, onStep: (s: string) => void): Promise<void> {
  const b = getBook()!;
  const vault = b.company!.vault;
  const vc = new VaultClient(rpc, vault);
  const vk = await keys.vault(vault);
  const items = await vc.items(period);
  const state = await vaultState(rpc, vault, vk);
  const vacct = await confidentialAccount(rpc, C().token, vault);
  const kAudS = await auditorKey(rpc, C().auditors, vacct.auditorId);
  const plan = await preparePlan(workerProvers, {
    vaultKeys: vk,
    state,
    auditorSender: kAudS,
    items: await Promise.all(
      items.map(async (it) => {
        const m = b.team.find((x) => x.agreementId === it.agreement_id)!;
        const w = await confidentialAccount(rpc, C().token, it.worker);
        return { agreementId: it.agreement_id, amount: BigInt(m.v!), rA: big(m.rA!), workerPvk: w.viewingKey, auditorRecipient: await auditorKey(rpc, C().auditors, w.auditorId) };
      }),
    ),
    onProof: (i) => onStep(`Prepared payment ${i + 1} of ${items.length} in your browser…`),
  });
  updateBook((x) => {
    x.plan = { ids: plan.payments.map((p) => p.agreementId), data: plan.payments.map((p) => b64(p.transferData)), deltas: plan.payments.map((p) => hex32(p.delta)) };
  });
  onStep("Signing the plan…");
  const sent = await rpc.send(who.signer, vc.signPlanOp(period, plan.payments.map((p) => p.agreementId), plan.payments.map((p) => p.hash)), "sign_plan");
  logActivity("Payday prepared and signed", who.label, sent.hash);
}

/** Anyone: uploads what is missing and checks the plan until it is armed. Resumes after a reload. */
export async function uploadAndCheck(rpc: Rpc, fee: Who, onStep: (s: string) => void): Promise<void> {
  const b = getBook()!;
  const vc = new VaultClient(rpc, b.company!.vault);
  let plan = await vc.plan();
  if (!plan) throw new Error("there is no signed plan for this vault");
  const payments: PlanPayment[] = b.plan!.data.map((d, i) => ({ agreementId: b.plan!.ids[i]!, transferData: unb64(d), delta: big(b.plan!.deltas[i]!), hash: new Uint8Array() }));
  const missing = payments.map((_, i) => i).filter((i) => !(plan!.uploaded & (1 << i)));
  for (const batch of uploadBatches(missing.length)) {
    const idx = batch.map((k) => missing[k]!);
    onStep(`Uploading payments ${idx[0]! + 1}–${idx[idx.length - 1]! + 1}…`);
    const sent = await rpc.send(fee.signer, vc.uploadPlanOp(idx.map((i) => planUploadScVal(i, payments[i]!))), "upload_plan");
    logActivity(`Payments ${idx[0]! + 1}–${idx[idx.length - 1]! + 1} uploaded`, fee.label, sent.hash);
  }
  plan = await vc.plan();
  while (plan && plan.armed_at === 0n) {
    const n = Math.min(3, plan.ids.length - plan.checked);
    onStep(`Checking payments ${plan.checked + 1}–${plan.checked + n} against the chain…`);
    const sent = await rpc.send(fee.signer, vc.checkPlanOp(n), "check_plan");
    plan = await vc.plan();
    logActivity(plan && plan.armed_at > 0n ? "Payday set: every payment checked" : `Payments up to ${plan?.checked} checked`, fee.label, sent.hash);
  }
}

/** Anyone, on payday: pays from the first unpaid payment, 3 per transaction. */
export async function payTeam(rpc: Rpc, who: Who, onStep: (s: string) => void): Promise<void> {
  const vc = new VaultClient(rpc, getBook()!.company!.vault);
  let plan = await vc.plan();
  while (plan) {
    const n = Math.min(3, plan.ids.length - plan.paid);
    onStep(`Paying ${plan.paid + 1}–${plan.paid + n} of ${plan.ids.length}…`);
    let sent;
    // The ledger's clock can trail this computer's by a few seconds at payday.
    for (let attempt = 1; ; attempt++) {
      try {
        sent = await rpc.send(who.signer, vc.payPlanOp(n), "pay_plan");
        break;
      } catch (e) {
        if (!/#31\b/.test(String((e as Error).message)) || attempt >= 12) throw e;
        onStep("Waiting a few seconds for the network's clock to reach payday…");
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
    logActivity(`Payments ${plan.paid + 1}–${plan.paid + n} paid`, who.label, sent.hash);
    plan = await vc.plan();
  }
}

/** "Go offline": forget the employer and vault keys in this tab. Payday still runs. */
export function goOffline() {
  updateBook((b) => {
    b.offline = true;
    b.employer = { address: b.employer.address };
    if (b.company) b.company = { ...b.company, vaultRoot: undefined };
  });
}

export const memberReady = (m: Member) => !!m.worker && !m.agreementId;
export type { TempWorker };

/**
 * The ordinary way: the employer makes and signs each payment. For a month
 * that cannot use a prepared payday (an item released, paid or reclaimed
 * already, or a discarded plan before payday). Resumes from the first unpaid item.
 */
export async function payOrdinary(rpc: Rpc, who: Who, keys: EmployerKeys, period: number, onStep: (s: string) => void): Promise<void> {
  const { buildPayment } = await import("@payday/core");
  const b = getBook()!;
  const vault = b.company!.vault;
  const vc = new VaultClient(rpc, vault);
  const vk = await keys.vault(vault);
  let state = await vaultState(rpc, vault, vk);
  const vacct = await confidentialAccount(rpc, C().token, vault);
  const kAudS = await auditorKey(rpc, C().auditors, vacct.auditorId);
  const items = (await vc.items(period)).filter((it) => it.status === 0);
  for (const [n, it] of items.entries()) {
    const m = b.team.find((x) => x.agreementId === it.agreement_id);
    if (!m?.v || !m.rA) throw new Error(`the salary for agreement ${it.agreement_id} is not known in this browser`);
    onStep(`Paying ${n + 1} of ${items.length}: making the proof in your browser…`);
    const w = await confidentialAccount(rpc, C().token, it.worker);
    const p = await buildPayment(workerProvers, { vaultKeys: vk, state, amount: BigInt(m.v), rA: big(m.rA), workerPvk: w.viewingKey, auditorRecipient: await auditorKey(rpc, C().auditors, w.auditorId), auditorSender: kAudS });
    onStep(`Paying ${n + 1} of ${items.length}: sign the payment…`);
    const sent = await rpc.send(who.signer, vc.settleOp(period, it.agreement_id, p.transferData, p.delta), "settle");
    logActivity(`${m.name} paid`, who.label, sent.hash);
    state = p.next;
  }
}

/** Why a funded month cannot use a prepared payday, or null if it can. */
export function planBlocked(run: { settled: number; reclaimed: number }, items: { status: number }[]): string | null {
  if (run.settled > 0 || run.reclaimed > 0) return "Someone in this month has already been paid or reclaimed.";
  if (items.some((i) => i.status === 2)) return "A worker gave up their pay for this month.";
  return null;
}
