// Payroll actions in the browser, built on @payday/core and the prover worker.
// Every function reads what it needs from chain and the wallet state; nothing
// here logs a salary, a blinding value or a key.
import { Contract, Keypair } from "@stellar/stellar-sdk";
import {
  FactoryClient,
  VaultClient,
  auditorKey,
  buildPayment,
  buildRegistration,
  computeRunFunding,
  confidentialAccount,
  createAgreementTerms,
  fetchRunEvents,
  fromBytes,
  hex,
  keypairSigner,
  newAccountKeys,
  opensCommitment,
  pointFrom,
  recoverVaultState,
  reviewOffer,
  sc,
  scValToNative,
  toBytes32,
  unhex,
  withdrawToSelf,
  type Opening,
  type Rpc,
  type Signer,
} from "@payday/core";
import { H, randomScalar, scalarMul } from "stellar-confidential-token-sdk";
import { DEPLOYMENT } from "../config.ts";
import { fundWithFriendbot } from "./cheat.ts";
import { workerProvers } from "../prover/client.ts";
import { getWallets, setWallets, updateWallets, type CompanyRecord, type Wallets, type WorkerRecord } from "./session.ts";

const C = DEPLOYMENT.contracts;
const big = (h: string) => BigInt("0x" + h);
const hex32 = (x: bigint) => hex(toBytes32(x));

export const PERIOD_NOW = (() => {
  const d = new Date();
  return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1;
})();

export const employerSigner = (w: Wallets): Signer => keypairSigner(Keypair.fromSecret(w.employer.secret));
export const workerSigner = (wk: WorkerRecord): Signer => keypairSigner(Keypair.fromSecret(wk.secret));

export const workerKeys = (wk: WorkerRecord) => newAccountKeys(C.token, big(wk.root));
export const vaultKeys = (co: CompanyRecord) => newAccountKeys(C.token, big(co.vaultRoot));

/** Creates an employer and `n` workers on testnet, funded by friendbot, and registers the workers. */
export async function createGuestWallets(rpc: Rpc, n: number, onProgress: (s: string) => void): Promise<void> {
  const employer = Keypair.random();
  const workers = Array.from({ length: n }, () => Keypair.random());
  onProgress("Funding temporary testnet accounts (friendbot)…");
  await Promise.all([employer, ...workers].map((k) => fundWithFriendbot(rpc, k.publicKey())));
  const w: Wallets = {
    mode: "guest",
    createdAt: new Date().toISOString(),
    factory: C.factory,
    employer: { secret: employer.secret(), address: employer.publicKey() },
    workers: workers.map((k) => ({ secret: k.secret(), address: k.publicKey(), root: hex32(randomScalar()), registered: false })),
  };
  setWallets(w);
  for (let i = 0; i < n; i++) {
    onProgress(`Registering worker ${i + 1} of ${n} on the confidential token (makes a proof in your browser)…`);
    await registerWorker(rpc, i);
  }
}

/** Registers every guest worker that is not registered yet (after a failed setup). */
export async function finishGuestSetup(rpc: Rpc, onProgress: (s: string) => void): Promise<void> {
  const w = getWallets()!;
  for (const [i, wk] of w.workers.entries()) {
    if (wk.registered) continue;
    // A registration that landed but whose answer was lost is already on chain.
    const onChain = await confidentialAccount(rpc, C.token, wk.address).then(() => true, () => false);
    if (onChain) {
      updateWallets((x) => {
        x.workers[i]!.registered = true;
      });
      continue;
    }
    onProgress(`registering worker ${i + 1} on the confidential token (makes a proof in your browser)…`);
    await registerWorker(rpc, i);
  }
}

export async function registerWorker(rpc: Rpc, index: number): Promise<void> {
  const w = getWallets()!;
  const wk = w.workers[index]!;
  const data = await buildRegistration(workerProvers, workerKeys(wk), wk.address);
  const op = new Contract(C.token).call("register", sc.addr(wk.address), sc.u32(0), sc.bytes(data));
  await rpc.send(workerSigner(wk), op, "worker register");
  updateWallets((x) => {
    x.workers[index]!.registered = true;
  });
}

export async function createCompany(rpc: Rpc, name: string): Promise<string> {
  const w = getWallets()!;
  const factory = new FactoryClient(rpc, C.factory);
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const vault = await factory.vaultAddress(w.employer.address, salt);
  const vaultRoot = randomScalar();
  const auditorSecret = randomScalar();
  const registration = await buildRegistration(workerProvers, newAccountKeys(C.token, vaultRoot), vault);
  await factory.createCompany(employerSigner(w), { employer: w.employer.address, salt, name, auditorPoint: scalarMul(auditorSecret, H), registerData: registration });
  const company = await new VaultClient(rpc, vault).company();
  updateWallets((x) => {
    x.company = { name, vault, vaultRoot: hex32(vaultRoot), auditorSecret: hex32(auditorSecret), auditorId: company.auditor_id, backupDownloaded: false, agreements: [] };
  });
  return vault;
}

/** Seals a hidden salary to a guest worker and offers it from the employer's vault. */
export async function offerSalary(rpc: Rpc, workerIndex: number, v: bigint, start = PERIOD_NOW): Promise<number> {
  const w = getWallets()!;
  const co = w.company!;
  const wk = w.workers[workerIndex]!;
  const acct = await confidentialAccount(rpc, C.token, wk.address);
  const terms = createAgreementTerms(v, acct.viewingKey);
  const vc = new VaultClient(rpc, co.vault);
  const sent = await rpc.send(employerSigner(w), vc.offerOp(wk.address, terms.cAgreed, terms.sealed, start), "offer_agreement");
  const id = Number(scValToNative(sent.returnValue!));
  updateWallets((x) => {
    x.company!.agreements.push({ id, workerIndex, worker: wk.address, v: v.toString(), rA: hex32(terms.rA), start });
  });
  return id;
}

export async function openRun(rpc: Rpc, period = PERIOD_NOW): Promise<void> {
  const w = getWallets()!;
  const vc = new VaultClient(rpc, w.company!.vault);
  const payBy = BigInt(Math.floor(Date.now() / 1000) + 7 * 86400);
  await rpc.send(employerSigner(w), vc.openRunOp(period, payBy), "open_run");
  updateWallets((x) => {
    x.company!.period = period;
  });
}

/** Mints the test dollars needed and funds the run with exactly the roster total. */
export async function fundRun(rpc: Rpc, onProgress: (s: string) => void): Promise<void> {
  const w = getWallets()!;
  const co = w.company!;
  if (!co.backupDownloaded && !co.backupSkipped) throw new Error("download the vault key backup first: without it the escrow could be lost");
  const vc = new VaultClient(rpc, co.vault);
  const items = await vc.items(co.period!);
  const terms = items.map((it) => {
    const a = co.agreements.find((x) => x.id === it.agreement_id);
    if (!a) throw new Error(`agreement ${it.agreement_id} is on the roster but not in this wallet`);
    return { v: BigInt(a.v), rA: big(a.rA) };
  });
  const f = computeRunFunding(terms);
  const signer = employerSigner(w);
  onProgress("Getting test dollars from the demo faucet…");
  for (let left = f.total; left > 0n; left -= 100_000_0000000n) {
    const n = left > 100_000_0000000n ? 100_000_0000000n : left;
    await rpc.send(signer, new Contract(C.underlying).call("mint", sc.addr(w.employer.address), sc.i128(n)), "mint test dollars");
  }
  onProgress("Funding the run with exactly the sum of the hidden salaries…");
  await rpc.send(signer, vc.fundRunOp(co.period!, f.total, f.rSum), "fund_run");
  const prev = co.state ? { v: BigInt(co.state.v), r: big(co.state.r) } : { v: 0n, r: 0n };
  updateWallets((x) => {
    x.company!.state = { v: (prev.v + f.total).toString(), r: hex32(prev.r) };
  });
}

/** The vault's spendable opening: the saved one if it opens the chain, else rebuilt from events. */
async function vaultState(rpc: Rpc, co: CompanyRecord): Promise<Opening> {
  const acct = await confidentialAccount(rpc, C.token, co.vault);
  if (co.state) {
    const saved = { v: BigInt(co.state.v), r: big(co.state.r) };
    if (opensCommitment(saved, acct.spendable)) return saved;
  }
  const rebuilt = recoverVaultState(await fetchRunEvents(rpc, co.vault, C.token), C.token, co.vault, vaultKeys(co).vk);
  if (!opensCommitment(rebuilt, acct.spendable)) {
    throw new Error("the vault balance on chain does not match this wallet; load the latest backup");
  }
  return rebuilt;
}

export type PayStatus = { agreementId: number; worker: string; status: "waiting" | "proving" | "submitting" | "paid" | "failed"; tx?: string; error?: string };

/**
 * Pays every unpaid worker on the roster, one after another (each proof
 * depends on the balance the previous payment left). After a reload it
 * starts again from the first unpaid worker, read from chain.
 */
export async function payEveryone(rpc: Rpc, onUpdate: (rows: PayStatus[]) => void): Promise<void> {
  const w = getWallets()!;
  const co = w.company!;
  const vc = new VaultClient(rpc, co.vault);
  const items = await vc.items(co.period!);
  const rows: PayStatus[] = items.map((it) => ({ agreementId: it.agreement_id, worker: it.worker, status: it.status === 1 ? "paid" : "waiting" }));
  onUpdate([...rows]);
  let state = await vaultState(rpc, co);
  const keys = vaultKeys(co);
  const vaultAcct = await confidentialAccount(rpc, C.token, co.vault);
  const kAudS = await auditorKey(rpc, C.auditors, vaultAcct.auditorId);
  for (const [i, it] of items.entries()) {
    if (it.status !== 0) continue;
    const a = co.agreements.find((x) => x.id === it.agreement_id)!;
    rows[i]!.status = "proving";
    onUpdate([...rows]);
    try {
      const wAcct = await confidentialAccount(rpc, C.token, it.worker);
      const kAudR = await auditorKey(rpc, C.auditors, wAcct.auditorId);
      const p = await buildPayment(workerProvers, {
        vaultKeys: keys,
        state,
        amount: BigInt(a.v),
        rA: big(a.rA),
        workerPvk: wAcct.viewingKey,
        auditorRecipient: kAudR,
        auditorSender: kAudS,
      });
      rows[i]!.status = "submitting";
      onUpdate([...rows]);
      const sent = await rpc.send(employerSigner(w), vc.settleOp(co.period!, it.agreement_id, p.transferData, p.delta), "settle");
      state = p.next;
      updateWallets((x) => {
        x.company!.state = { v: state.v.toString(), r: hex32(state.r) };
      });
      rows[i] = { ...rows[i]!, status: "paid", tx: sent.hash };
      onUpdate([...rows]);
    } catch (e) {
      rows[i] = { ...rows[i]!, status: "failed", error: (e as Error).message };
      onUpdate([...rows]);
      throw e;
    }
  }
}

export interface OfferView {
  id: number;
  status: number;
  start: number;
  review: ReturnType<typeof reviewOffer>;
}

export async function workerOffers(rpc: Rpc, vault: string, wk: WorkerRecord): Promise<OfferView[]> {
  const vc = new VaultClient(rpc, vault);
  const ids = new Set<number>([...(await vc.liveAgreements())]);
  // Also show ended or decided agreements this wallet knows of.
  for (const a of getWallets()?.company?.agreements ?? []) if (a.worker === wk.address) ids.add(a.id);
  const out: OfferView[] = [];
  for (const id of [...ids].sort((a, b) => a - b)) {
    const a = await vc.agreement(id).catch(() => null);
    if (!a || a.worker !== wk.address) continue;
    const sealed = await vc.sealedTerms(id);
    out.push({ id, status: a.status, start: a.start_period, review: reviewOffer(pointFrom(a.c_agreed), sealed, workerKeys(wk).vk) });
  }
  return out;
}

export async function acceptOffer(rpc: Rpc, vault: string, wk: WorkerRecord, id: number): Promise<string> {
  const vc = new VaultClient(rpc, vault);
  const a = await vc.agreement(id);
  const review = reviewOffer(pointFrom(a.c_agreed), await vc.sealedTerms(id), workerKeys(wk).vk);
  if (!review.ok) throw new Error(`refusing to accept: ${review.reason}`);
  return (await rpc.send(workerSigner(wk), vc.acceptOp(id, pointFrom(a.c_agreed)), "accept_agreement")).hash;
}

export async function declineOffer(rpc: Rpc, vault: string, wk: WorkerRecord, id: number): Promise<string> {
  const op = new Contract(vault).call("decline_agreement", sc.u32(id));
  return (await rpc.send(workerSigner(wk), op, "decline_agreement")).hash;
}

/** Withdraws `amount` of a guest worker's pay to their own public account. */
export async function withdrawPay(rpc: Rpc, index: number, amount: bigint, onStep: (s: "merging" | "proving" | "submitting") => void) {
  const wk = getWallets()!.workers[index]!;
  return withdrawToSelf(rpc, workerProvers.withdraw!, {
    token: C.token,
    auditors: C.auditors,
    account: wk.address,
    signer: workerSigner(wk),
    keys: workerKeys(wk),
    amount,
    onStep,
  });
}

export { fromBytes, unhex };
