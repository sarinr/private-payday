// Payroll actions. Only steps that need a person's permission are signed by that person; the rest use
// the page's fee account. Nothing here logs a salary, a blinding value or a key.
import { Contract, Keypair } from "@stellar/stellar-sdk";
import {
  BalanceUnknown,
  FactoryClient,
  accountOrNull,
  TxFailed,
  VaultClient,
  auditorKey,
  commit,
  buildRegistration,
  computeRunFunding,
  confidentialAccount,
  createAgreementTerms,
  hex,
  keypairSigner,
  networkBusy,
  newAccountKeys,
  offerScVal,
  planUploadScVal,
  pointFrom,
  preparePlan,
  readVaultState,
  reviewOffer,
  sc,
  scValToNative,
  toBytes32,
  uploadBatches,
  type Agreement,
  type Deployment,
  type Opening,
  type SavedVaultState,
  type Rpc,
  type Signer,
} from "@payday/core";
import { H, randomScalar, scalarMul, type KeyPair } from "stellar-confidential-token-sdk";
import { NEW, NEW_CIRCLE } from "../config.ts";
import { fundWithFriendbot } from "./cheat.ts";
import { timings, workerProvers } from "../prover/client.ts";
import { getBook, setBook, updateBook, type Book, type Member, type TempWorker } from "./book.ts";
import { logActivity } from "./activity.ts";
import { R_MOD, type WalletKeys } from "./keys.ts";
import { fromJson, toJson } from "./keep.ts";
import { dropPlan, loadPlan, missingUploads, savePlan, type PlanData } from "./plan-store.ts";

/** The deployment of the payroll this tab works on (test dollars or Circle testnet USDC). */
export const dep = () => depOf(getBook()?.factory);
/** Screens outside this tab's payroll (an invite, My pay) must pass the deployment on explicitly. */
export const depOf = (factory?: string): Deployment => (factory === NEW_CIRCLE.contracts.factory ? NEW_CIRCLE : NEW);
export const C = () => dep().contracts;
export const unit = (d = dep()) => d.underlying_asset?.symbol ?? "PTD";
const big = (h: string) => BigInt("0x" + h);
const hex32 = (x: bigint) => hex(toBytes32(x));
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unhex = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));

export const PERIOD_NOW = (() => {
  const d = new Date();
  return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1;
})();

/** Seconds one payment proof takes in this browser, from the proofs it already made. */
export function proofSecs(): number {
  const t = timings.filter((x) => x.circuit === "transfer").slice(-3);
  if (t.length) return t.reduce((a, x) => a + x.ms, 0) / t.length / 1000;
  const r = timings.slice(-3);
  // A transfer proof takes about twice a registration proof.
  return r.length ? (2 * r.reduce((a, x) => a + x.ms, 0)) / r.length / 1000 : 15;
}

/**
 * The earliest safe payday for a month prepared right away: payday only has
 * to come after the employer signs the plan. Opening and locking, making `n`
 * proofs and signing, measured in this browser, plus a margin. When testnet
 * answered TRY_AGAIN_LATER in the last 10 minutes, each of those transactions can
 * wait a minute or more, so 90 s more are allowed. Uploading and checking may
 * finish after payday.
 */
export function paydayAfterSigning(n: number): number {
  const busy = Date.now() - networkBusy.at < 600_000 ? 90 : 0;
  return Math.floor(Date.now() / 1000) + Math.ceil(30 + n * proofSecs() * 1.5 + 15 + 30 + busy);
}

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

const vaultNow = () => getBook()?.company?.vault;
/** Records a confirmed transaction in Activity. Never throws. */
const note = (who: Who, what: string, hash: string, vault = vaultNow()) => logActivity(vault, who.address, what, who.label, hash);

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
    factory: (usdc ? NEW_CIRCLE : NEW).contracts.factory,
    employer: { address: employer.publicKey(), secret: employer.secret() },
    fee: { address: fee.publicKey(), secret: fee.secret() },
    workers: workers.map((k) => ({ address: k.publicKey(), secret: k.secret(), root: hex32(randomScalar()), auditor: hex32(randomScalar()), joined: false })),
    team: workers.map((_, i) => ({ name: `Worker ${i + 1}` })),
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

/**
 * Creates the company. Wallet employers use a salt from their keys, so the
 * vault can be found again. Temporary payrolls write the salt and keys into
 * the book before sending, so a reload during creation finds the company.
 */
export async function createCompany(rpc: Rpc, who: Who, name: string, keys: { salt: Uint8Array; vaultKeys?: (v: string) => Promise<KeyPair>; auditor?: (v: string) => Promise<bigint> }): Promise<string> {
  const factory = new FactoryClient(rpc, C().factory);
  const vault = await factory.vaultAddress(who.address, keys.salt);
  // A wallet's company has one address: it exists already when only the reads after its creation failed.
  if (keys.vaultKeys && (await factory.isCompany(vault))) {
    const co = await new VaultClient(rpc, vault).company();
    updateBook((b) => (b.company = { name: co.name, vault, auditorId: co.auditor_id }));
    return vault;
  }
  const vaultRoot = keys.vaultKeys ? undefined : randomScalar();
  const auditorSecret = keys.auditor ? await keys.auditor(vault) : randomScalar();
  if (vaultRoot) {
    updateBook((b) => {
      b.pendingCompany = { name, salt: hex(keys.salt), vaultRoot: hex32(vaultRoot), auditorSecret: hex32(auditorSecret) };
    });
  }
  const vk = keys.vaultKeys ? await keys.vaultKeys(vault) : newAccountKeys(C().token, vaultRoot!);
  const registration = await buildRegistration(workerProvers, vk, vault);
  const sent = await factory.createCompany(who.signer, { employer: who.address, salt: keys.salt, name, auditorPoint: scalarMul(auditorSecret, H), registerData: registration });
  note(who, "Company created", sent.hash, vault);
  // A new vault is empty: nothing older has to be read.
  await updateKept(vault, () => ({ saved: { state: { v: 0n, r: 0n }, receiving: { v: 0n, r: 0n }, ledger: sent.ledger - 1 } })).catch(() => undefined);
  const company = await new VaultClient(rpc, vault).company();
  updateBook((b) => {
    b.company = { name, vault, auditorId: company.auditor_id, createdTx: sent.hash, ...(vaultRoot ? { vaultRoot: hex32(vaultRoot), auditorSecret: hex32(auditorSecret) } : {}) };
    b.pendingCompany = undefined;
  });
  return vault;
}

/** After a reload during creation: the company exists if its vault does. Returns true if it was found. */
export async function resumeCompany(rpc: Rpc): Promise<boolean> {
  const b = getBook();
  const p = b?.pendingCompany;
  if (!b || b.company || !p) return false;
  const factory = new FactoryClient(rpc, C().factory);
  const vault = await factory.vaultAddress(b.employer.address, unhex(p.salt));
  if (!(await factory.isCompany(vault))) return false;
  const company = await new VaultClient(rpc, vault).company();
  updateBook((x) => {
    x.company = { name: p.name, vault, auditorId: company.auditor_id, vaultRoot: p.vaultRoot, auditorSecret: p.auditorSecret };
    x.pendingCompany = undefined;
  });
  return true;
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
  const vc = new VaultClient(rpc, vault);
  // Registered already (an earlier attempt went through): only the join request may be missing.
  const registered = await accountOrNull(rpc, depOf(factory).contracts.token, who.address);
  if (!registered) {
    const reg = await buildRegistration(workerProvers, keys, who.address);
    try {
      // Retries when someone else took the next auditor id at the same moment.
      return (await new FactoryClient(rpc, factory).join(who.signer, { worker: who.address, vault, inviteId, auditorPoint: scalarMul(auditorSecret, H), registerData: reg })).hash;
    } catch (e) {
      // "Already has its own auditor key": the account is registered after all; read the chain and go on.
      if (!(e instanceof TxFailed && e.contractError === 1 && /\bjoin\b/.test(e.message))) throw e;
    }
  }
  if ((await vc.joins(inviteId)).includes(who.address)) return "";
  return (await rpc.send(who.signer, vc.requestJoinOp(who.address, inviteId), "request_join")).hash;
}

/** Temporary workers join the temporary company, all at once (a join that loses the shared auditor id retries). */
export async function joinTempWorkers(rpc: Rpc, onStep: (s: string) => void): Promise<void> {
  const b = getBook()!;
  const vault = b.company!.vault;
  const invite = b.invite ? unhex(b.invite) : crypto.getRandomValues(new Uint8Array(32));
  if (!b.invite) updateBook((x) => (x.invite = hex(invite)));
  const left = b.workers.map((w, i) => ({ w, i })).filter(({ w }) => !w.joined);
  if (!left.length) return;
  onStep(left.length === 1 ? `Worker ${left[0]!.i + 1} joins…` : `${left.length} workers join at once…`);
  await Promise.all(
    left.map(async ({ w, i }) => {
      const already = await accountOrNull(rpc, C().token, w.address);
      if (!already) {
        const hash = await joinVault(rpc, tempWho(w.secret!, `Worker ${i + 1}`), newAccountKeys(C().token, big(w.root)), big(w.auditor), vault, invite);
        logActivity(vault, w.address, `Worker ${i + 1} joined`, `Worker ${i + 1}`, hash);
      }
      updateBook((x) => {
        x.workers[i]!.joined = true;
        x.team[i]!.worker = w.address;
      });
    }),
  );
}

// ---- offers --------------------------------------------------------------

/**
 * The first month a new offer can start in, read from the contract: the month after the last
 * opened one; before any month is opened, the earliest signed start, else this month.
 */
export async function offerStartFromChain(vc: VaultClient): Promise<number> {
  const next = Number(await vc.nextPeriod());
  if (next) return next;
  const starts: number[] = [];
  for (const id of await vc.liveAgreements()) {
    const a = await vc.agreement(id);
    if (a.status === 1) starts.push(Number(a.start_period));
  }
  return starts.length ? Math.min(...starts) : PERIOD_NOW;
}

/**
 * Sends every offer that is ready in one transaction (one approval). Each
 * salary and blinding value is written down before the transaction, and an
 * offer that is already on chain for a worker (sent before a reload) is
 * adopted when it opens with those values: an offer is never sent twice.
 */
export async function sendOffers(rpc: Rpc, who: Who, rows: { index: number; worker: string; v: bigint }[], blinds?: Blinds): Promise<number[]> {
  const b = getBook()!;
  const vault = b.company!.vault;
  const vc = new VaultClient(rpc, vault);
  const start = await offerStartFromChain(vc);
  // A read error is thrown, not skipped: a skipped offer could be sent twice.
  const all = await allAgreements(rpc, vault);
  // Offers already on chain for these workers, with exactly these terms.
  const found = new Map<number, number>();
  const planned: { r: (typeof rows)[number]; rA: bigint }[] = [];
  for (const r of rows) {
    const mine = all.filter((x) => x.a.worker === r.worker);
    const kept = b.team[r.index]?.v === r.v.toString() ? b.team[r.index]?.rA : undefined;
    let rA: bigint | null = null;
    for (const { id, a } of mine) {
      if (a.status > 1 || [...found.values()].includes(id)) continue;
      rA = blinds ? await openingBlind(blinds, vault, r.worker, mine.length, r.v, a.c_agreed) : kept && commit(r.v, big(kept)).equals(pointFrom(a.c_agreed)) ? big(kept) : null;
      if (rA) {
        found.set(r.index, id);
        break;
      }
    }
    // The random one is reduced below the BN254 scalar modulus, as offers need.
    const earlier = mine.length + planned.filter((p) => p.r.worker === r.worker && !found.has(p.r.index)).length;
    planned.push({ r, rA: rA ?? (blinds ? await blinds.agreementBlind(vault, r.worker, earlier, r.v) : kept ? big(kept) : randomScalar() % R_MOD || 1n) });
  }
  updateBook((x) => {
    for (const p of planned) Object.assign(x.team[p.r.index]!, { v: p.r.v.toString(), rA: hex32(p.rA) });
  });
  const left = planned.filter((p) => !found.has(p.r.index));
  let ids: number[] = [];
  if (left.length) {
    const made = await Promise.all(
      left.map(async (p) => {
        const acct = await confidentialAccount(rpc, C().token, p.r.worker);
        return { p, terms: createAgreementTerms(p.r.v, acct.viewingKey, { rA: p.rA, e: randomScalar(), nonce: randomScalar() }) };
      }),
    );
    const sent = await rpc.send(who.signer, vc.offerAgreementsOp(made.map((m) => offerScVal({ worker: m.p.r.worker, cAgreed: m.terms.cAgreed, sealed: m.terms.sealed, startPeriod: start }))), "offer_agreements");
    ids = (scValToNative(sent.returnValue!) as number[]).map(Number);
    made.forEach((m, i) => found.set(m.p.r.index, ids[i]!));
    note(who, left.length === 1 ? "Offer sent" : `${left.length} offers sent`, sent.hash);
  }
  updateBook((x) => {
    for (const [index, id] of found) x.team[index]!.agreementId = id;
  });
  return rows.map((r) => found.get(r.index)!);
}

/** Where a wallet employer's blinding values come from (`WalletKeys`). */
export type Blinds = Pick<WalletKeys, "agreementBlind" | "oldAgreementBlind">;

/** The r_a that opens `cAgreed` with the amount `v`, for a worker with `count` agreements in the vault; null when none does. */
export async function openingBlind(blinds: Blinds, vault: string, worker: string, count: number, v: bigint, cAgreed: Uint8Array): Promise<bigint | null> {
  const c = pointFrom(cAgreed);
  const opens = (rA: bigint) => commit(v, rA).equals(c);
  for (let n = 0; n < count; n++) {
    const rA = await blinds.agreementBlind(vault, worker, n, v);
    if (opens(rA)) return rA;
  }
  const old = await blinds.oldAgreementBlind(vault, worker);
  return opens(old) ? old : null;
}

/** A typed salary with the r_a that opens the agreement on chain, or null when it is not the agreed salary. */
export async function recoverSalaries(rpc: Rpc, vault: string, blinds: Blinds, rows: { id: number; v: bigint | null }[]): Promise<({ v: string; rA: string } | null)[]> {
  const all = await allAgreements(rpc, vault);
  return Promise.all(
    rows.map(async ({ id, v }) => {
      const a = all.find((x) => x.id === id)?.a;
      if (v === null || !a) return null;
      const rA = await openingBlind(blinds, vault, a.worker, all.filter((x) => x.a.worker === a.worker).length, v, a.c_agreed);
      return rA === null ? null : { v: v.toString(), rA: hex32(rA) };
    }),
  );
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

/**
 * The worker's agreements in a vault, oldest first, from public data (no keys). Declined and
 * withdrawn ones are not in the live list: ids count up from 1, so the rest are read in order.
 */
export async function agreementsOf(rpc: Rpc, vault: string, worker: string): Promise<{ id: number; status: number; start: number }[]> {
  return (await allAgreements(rpc, vault)).filter(({ a }) => a.worker === worker).map(({ id, a }) => ({ id, status: a.status, start: a.start_period }));
}

async function allAgreements(rpc: Rpc, vault: string): Promise<{ id: number; a: Agreement }[]> {
  const vc = new VaultClient(rpc, vault);
  const top = Math.max(0, ...(await vc.liveAgreements()));
  const out: { id: number; a: Agreement }[] = [];
  for (let from = 1; ; from += 8) {
    const batch = await Promise.all(Array.from({ length: 8 }, (_, i) => from + i).map((id) =>
      vc.agreement(id).then((a) => ({ id, a }), (e) => {
        // Only "no such agreement" ends the list: a read error is thrown.
        if (e instanceof TxFailed && e.contractError === 4) return { id, a: null };
        throw e;
      })));
    for (const { id, a } of batch) if (a) out.push({ id, a });
    if (batch.some(({ id, a }) => !a && id > top)) return out;
  }
}

/** The offer to show a worker: the open or signed one, else the last declined one. */
export const currentOffer = <T extends { status: number }>(o: T[]): T | null => o.find((x) => x.status === 0 || x.status === 1) ?? o.filter((x) => x.status === 2).at(-1) ?? null;

/** The worker's offers in a vault, opened with their viewing key. */
export async function workerOffers(rpc: Rpc, vault: string, worker: string, keys: KeyPair): Promise<OfferView[]> {
  const vc = new VaultClient(rpc, vault);
  const out: OfferView[] = [];
  for (const { id } of await agreementsOf(rpc, vault, worker)) {
    const a = await vc.agreement(id);
    const review = reviewOffer(pointFrom(a.c_agreed), await vc.sealedTerms(id), keys.vk);
    out.push({ id, status: a.status, start: a.start_period, v: review.ok ? review.v : undefined, rA: review.ok ? review.rA : undefined, ok: review.ok, reason: review.ok ? undefined : review.reason });
  }
  return out;
}

export async function signOffer(rpc: Rpc, who: Who, vault: string, keys: KeyPair, id: number): Promise<string> {
  const vc = new VaultClient(rpc, vault);
  const a = await vc.agreement(id);
  // Signed already (an earlier attempt went through): nothing to send.
  if (a.status === 1) return "";
  const review = reviewOffer(pointFrom(a.c_agreed), await vc.sealedTerms(id), keys.vk);
  if (!review.ok) throw new Error(`refusing to sign: ${review.reason}`);
  const sent = await rpc.send(who.signer, vc.acceptOp(id, pointFrom(a.c_agreed)), "accept_agreement");
  note(who, `${who.label === "you" ? "You" : who.label} signed`, sent.hash, vault);
  return sent.hash;
}

export async function declineOfferAs(rpc: Rpc, who: Who, vault: string, id: number): Promise<string> {
  const vc = new VaultClient(rpc, vault);
  if ((await vc.agreement(id)).status === 2) return "";
  const sent = await rpc.send(who.signer, vc.declineOp(id), "decline_agreement");
  note(who, `${who.label === "you" ? "You" : who.label} declined`, sent.hash, vault);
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
  const run = await vc.runOrNull(period);
  if (!run || run.status === 1) {
    // Written down first: the page keeps this month while the chain catches up with the new run.
    updateBook((x) => {
      if (!(x.months ?? []).includes(period)) x.months = [...(x.months ?? []), period].sort();
    });
    const sent = await rpc.send(who.signer, vc.openRunOp(period, BigInt(payBy)), "open_run");
    note(who, "Payroll month opened", sent.hash);
  }
  updateBook((x) => {
    x.period = period;
    x.payBy = payBy;
    if (!(x.months ?? []).includes(period)) x.months = [...(x.months ?? []), period].sort();
  });
}

/** Locks the money from the employer's Stellar balance (test dollars minted first). */
export async function lockFromStellar(rpc: Rpc, who: Who, period: number, mintTestDollars: boolean, onStep: (s: string) => void): Promise<void> {
  const b = getBook()!;
  const vc = new VaultClient(rpc, b.company!.vault);
  const f = await runFunding(rpc, period);
  if (mintTestDollars) {
    onStep("Getting test dollars from the demo faucet…");
    // An earlier try may have got them already: the faucet gives an account only so much.
    const has = BigInt(await rpc.view<bigint>(C().underlying, "balance", [sc.addr(who.address)]));
    for (let left = f.total - has; left > 0n; left -= 100_000_0000000n) {
      const n = left > 100_000_0000000n ? 100_000_0000000n : left;
      await rpc.send(who.signer, new Contract(C().underlying).call("mint", sc.addr(who.address), sc.i128(n)), "mint test dollars");
    }
  }
  onStep("Locking exactly the sum of the hidden salaries…");
  const sent = await rpc.send(who.signer, vc.fundRunOp(period, f.total, f.rSum), "fund_run");
  updateBook((x) => {
    x.funding = { source: "stellar" };
  });
  note(who, "Money locked", sent.hash);
}

/** Commits the total for funding from the vault's balance (cross-chain). One approval. */
export async function commitFunding(rpc: Rpc, who: Who, period: number): Promise<bigint> {
  const vc = new VaultClient(rpc, getBook()!.company!.vault);
  const f = await runFunding(rpc, period);
  const existing = await vc.commitment(period);
  if (!existing || existing.total !== f.total) {
    const sent = await rpc.send(who.signer, vc.commitFundingOp(period, f.total, f.rSum), "commit_funding");
    note(who, "Total committed", sent.hash);
  }
  return f.total;
}

/** Anyone: funds the committed run once the money has arrived. */
export async function fundFromBalance(rpc: Rpc, fee: Who, period: number): Promise<string> {
  const vc = new VaultClient(rpc, getBook()!.company!.vault);
  const sent = await rpc.send(fee.signer, vc.fundFromBalanceOp(period), "fund_from_balance");
  note(fee, "Money locked from the arrived USDC", sent.hash);
  return sent.hash;
}

// ---- payday --------------------------------------------------------------

/** Where the vault's opening is kept between visits (the payroll in this tab, or encrypted for a wallet). */
export interface VaultKept {
  saved: SavedVaultState | null;
  /** The spendable opening expected after a prepared payday, or left by the last ordinary payment. */
  afterPlan?: Opening;
}
export interface VaultKeeper {
  get(vault: string): Promise<VaultKept>;
  put(vault: string, kept: VaultKept): Promise<void>;
}
const bookKeeper: VaultKeeper = {
  async get() {
    const k = getBook()?.vaultKept;
    return k ? fromJson<VaultKept>(k) : { saved: null };
  },
  async put(_vault, kept) {
    updateBook((b) => (b.vaultKept = toJson(kept)));
  },
};
let keeper: VaultKeeper = bookKeeper;
/** A wallet employer keeps the vault state encrypted; null goes back to the payroll in this tab. */
export function setVaultKeeper(k: VaultKeeper | null) {
  keeper = k ?? bookKeeper;
}

let turn: Promise<unknown> = Promise.resolve();
/** Changes what is kept, one change at a time, from what is kept at that moment: a slow read never undoes a newer one. */
function updateKept(vault: string, f: (now: VaultKept) => VaultKept): Promise<void> {
  const k = keeper;
  const mine = turn.then(async () => k.put(vault, f(await k.get(vault))));
  turn = mine.catch(() => undefined);
  return mine;
}

/** A read replaces an older one. One that could not open what waits in the vault never replaces one that did. */
const keepRead = (s: SavedVaultState) => (now: VaultKept): VaultKept =>
  s.ledger < (now.saved?.ledger ?? 0) || (!s.receiving && now.saved?.receiving) ? now : { ...now, saved: s };

/** The vault's openings: from the kept state and the events since it, checked against chain, and kept again. */
async function readVault(rpc: Rpc, vault: string, vk: KeyPair, token = C().token): Promise<SavedVaultState> {
  const kept = await keeper.get(vault);
  const s = await readVaultState(rpc, token, vault, vk.vk, kept.saved, kept.afterPlan ? [kept.afterPlan] : []);
  await updateKept(vault, keepRead(s));
  return s;
}

/**
 * Reads and keeps the vault's state while RPC still has the events of what strangers sent to it. False when
 * something in it can't be opened. Throws on a read error.
 */
export async function refreshVault(rpc: Rpc, vault: string, vk: KeyPair, token: string): Promise<boolean> {
  try {
    return !!(await readVault(rpc, vault, vk, token)).receiving;
  } catch (e) {
    if (e instanceof BalanceUnknown) return false;
    throw e;
  }
}

/** The vault holds money that this browser can't open: the next funding would mix it in. */
export class VaultUnreadable extends Error {
  /** `sent`: only what strangers sent can't be opened. Otherwise the vault's own balance can't be. */
  constructor(readonly sent: boolean) {
    super("the vault holds money that this browser can't open");
  }
}
export class VaultNotRead extends Error {}

/** Tests make the pause short. */
export const vaultReads = { attempts: 3, pauseMs: 2500 };

/**
 * Before any money moves: everything in the vault must open, or the money locked now could not be paid from the
 * app. Asked again before saying no, because RPC's balance and events can be a ledger apart.
 */
export async function checkVault(rpc: Rpc, keys: EmployerKeys): Promise<void> {
  const vault = getBook()!.company!.vault;
  const vk = await keys.vault(vault);
  let sent = false;
  for (let i = 1; i <= vaultReads.attempts; i++) {
    try {
      if ((await readVault(rpc, vault, vk)).receiving) return;
      sent = true;
    } catch (e) {
      if (!(e instanceof BalanceUnknown)) throw new VaultNotRead(String((e as Error)?.message ?? e));
      sent = false;
    }
    if (i < vaultReads.attempts) await new Promise((r) => setTimeout(r, vaultReads.pauseMs));
  }
  throw new VaultUnreadable(sent);
}

/** Takes a backup's vault state only when it opens the vault, or when this browser has none. False when it does not open it. */
export async function adoptVault(rpc: Rpc, vault: string, vk: KeyPair, token: string, from: VaultKept): Promise<boolean> {
  try {
    const s = await readVaultState(rpc, token, vault, vk.vk, from.saved, from.afterPlan ? [from.afterPlan] : []);
    if (s.receiving) {
      await updateKept(vault, (now) => ({ saved: s, afterPlan: now.afterPlan ?? from.afterPlan }));
      return true;
    }
  } catch (e) {
    if (!(e instanceof BalanceUnknown)) throw e;
  }
  await updateKept(vault, (now) => (now.saved ? now : from));
  return false;
}

/** Prepares every payment in the browser and signs the plan once (one approval). */
export async function prepareAndSign(rpc: Rpc, who: Who, keys: EmployerKeys, period: number, onStep: (s: string) => void): Promise<void> {
  // A plan signed before a reload can still be on its way (a busy network queues it). Wait for it: if it lands,
  // its payments are the ones kept in this tab, and preparing new ones would not match the signed hashes.
  const pending = (getBook()!.plan ?? loadPlan(getBook()!.company!.vault, period))?.signed;
  if (pending && pending.period === period && (await planSignLanded(rpc, pending, onStep))) return;
  const b = getBook()!;
  const vault = b.company!.vault;
  const vc = new VaultClient(rpc, vault);
  const vk = await keys.vault(vault);
  const items = await vc.items(period);
  const { state } = await readVault(rpc, vault, vk);
  const vacct = await confidentialAccount(rpc, C().token, vault);
  const kAudS = await auditorKey(rpc, C().auditors, vacct.auditorId);
  const plan = await preparePlan(workerProvers, {
    vaultKeys: vk,
    state,
    auditorSender: kAudS,
    items: await Promise.all(
      items.map(async (it) => {
        const m = b.team.find((x) => x.agreementId === it.agreement_id);
        if (!m?.v || !m.rA) throw new Error(`the salary for agreement ${it.agreement_id} is not known in this browser`);
        const w = await confidentialAccount(rpc, C().token, it.worker);
        return { agreementId: it.agreement_id, amount: BigInt(m.v), rA: big(m.rA), workerPvk: w.viewingKey, auditorRecipient: await auditorKey(rpc, C().auditors, w.auditorId) };
      }),
    ),
    onProof: (i) => onStep(`Prepared payment ${i + 1} of ${items.length} in your browser…`),
  });
  const data: PlanData = { ids: plan.payments.map((p) => p.agreementId), data: plan.payments.map((p) => b64(p.transferData)), deltas: plan.payments.map((p) => hex32(p.delta)) };
  updateBook((x) => (x.plan = data));
  // Kept so next month can open the vault after RPC drops these events.
  await updateKept(vault, (now) => ({ ...now, afterPlan: plan.end }));
  onStep("Signing the plan…");
  const sent = await rpc.send(who.signer, vc.signPlanOp(period, plan.payments.map((p) => p.agreementId), plan.payments.map((p) => p.hash)), "sign_plan", undefined, {
    onSigned: (hash, until) => {
      const signed = { ...data, signed: { hash, until, period } };
      updateBook((x) => (x.plan = signed));
      savePlan(period, signed);
    },
  });
  note(who, "Payday prepared and signed", sent.hash);
}

/** Whether a signed plan transaction went through. Throws when the chain can't say: then no new plan is made. */
async function planSignLanded(rpc: Rpc, tx: { hash: string; until: number }, onStep: (s: string) => void): Promise<boolean> {
  onStep("Checking on Stellar whether the signed plan went through…");
  return (await rpc.outcome(tx.hash, tx.until)) === "SUCCESS";
}

/** Anyone: uploads what is missing and checks the plan until it is armed. Resumes after a reload. */
export async function uploadAndCheck(rpc: Rpc, fee: Who, onStep: (s: string) => void): Promise<void> {
  const vault = getBook()!.company!.vault;
  const vc = new VaultClient(rpc, vault);
  let plan = await vc.plan();
  if (!plan) throw new Error("there is no signed plan for this vault");
  const period = Number(plan.period);
  const missing = plan.armed_at > 0n ? [] : await missingUploads(vault, plan);
  if (!missing) throw new Error("the prepared payments are not in this browser");
  for (const batch of uploadBatches(missing.length)) {
    const idx = batch.map((k) => missing[k]!.index);
    onStep(`Uploading payments ${idx[0]! + 1}–${idx[idx.length - 1]! + 1}…`);
    const sent = await rpc.send(fee.signer, vc.uploadPlanOp(batch.map((k) => planUploadScVal(missing[k]!.index, missing[k]!))), "upload_plan");
    note(fee, `Payments ${idx[0]! + 1}–${idx[idx.length - 1]! + 1} uploaded`, sent.hash);
  }
  plan = await vc.plan();
  while (plan && plan.armed_at === 0n) {
    const n = Math.min(3, plan.ids.length - plan.checked);
    onStep(`Checking payments ${plan.checked + 1}–${plan.checked + n} against the chain…`);
    const sent = await rpc.send(fee.signer, vc.checkPlanOp(n), "check_plan");
    plan = await vc.plan();
    note(fee, plan && plan.armed_at > 0n ? "Payday set: every payment checked" : `Payments up to ${plan?.checked} checked`, sent.hash);
  }
  if (plan && plan.armed_at > 0n) dropPlan(vault, period);
}

/**
 * Discards a signed plan that can't be finished (one approval). Never one that is armed: the contract refuses
 * that too.
 */
export async function discardPlan(rpc: Rpc, who: Who): Promise<void> {
  const vault = getBook()!.company!.vault;
  const vc = new VaultClient(rpc, vault);
  const plan = await vc.plan();
  if (!plan) return;
  if (plan.armed_at > 0n) throw new Error("payday is already set");
  const sent = await rpc.send(who.signer, vc.discardPlanOp(who.address), "discard_plan");
  dropPlan(vault, Number(plan.period));
  updateBook((b) => (b.plan = undefined));
  note(who, "Unfinished payday discarded", sent.hash);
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
    note(who, `Payments ${plan.paid + 1}–${plan.paid + n} paid`, sent.hash);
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
  let { state } = await readVault(rpc, vault, vk);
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
    note(who, `${m.name} paid`, sent.hash);
    state = p.next;
    // The read before the payments stays: what the vault received since then is counted from there.
    await updateKept(vault, (now) => ({ ...now, afterPlan: state }));
  }
}

/** Why a funded month cannot use a prepared payday, or null if it can. */
export function planBlocked(run: { settled: number; reclaimed: number }, items: { status: number }[]): string | null {
  if (run.settled > 0 || run.reclaimed > 0) return "Someone in this month has already been paid or reclaimed.";
  if (items.some((i) => i.status === 2)) return "A worker gave up their pay for this month.";
  return null;
}
