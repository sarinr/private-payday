// Typed access to PayrollVault and PaydayFactory.
import { Address, Contract, xdr, type SorobanDataBuilder } from "@stellar/stellar-sdk";
import { pointBytes, pointFrom, toBytes32, type Point } from "./curve.ts";
import { Rpc, TxFailed, nativeToScVal, sc, type Sent, type Signer } from "./chain.ts";
import type { SealedTerms } from "./terms.ts";

/** Contract enum values. */
export const AgreementStatus = { Offered: 0, Active: 1, Declined: 2, Withdrawn: 3, Ended: 4 } as const;
export const RunStatus = { Open: 0, Cancelled: 1, Funded: 2, Settled: 3, ClosedIncomplete: 4 } as const;
export const ItemStatus = { Pending: 0, Settled: 1, Released: 2, Reclaimed: 3 } as const;
export const RUN_STATUS_NAME = ["Open", "Cancelled", "Funded", "Settled", "ClosedIncomplete"] as const;

export interface Company {
  employer: string;
  name: string;
  token: string;
  usdc: string;
  auditor_id: number;
  reclaim_delay_secs: bigint;
  account_open: boolean;
}

export interface Agreement {
  id: number;
  worker: string;
  c_agreed: Uint8Array;
  status: number;
  start_period: number;
  last_period: number;
  accepted_at: bigint;
}

export interface Run {
  period: number;
  status: number;
  pay_by: bigint;
  roster_len: number;
  settled: number;
  reclaimed: number;
  c_sum: Uint8Array;
  total: bigint;
  r_sum: Uint8Array;
  reopened: number;
  opened_at: bigint;
  funded_at: bigint;
  closed_at: bigint;
}

export interface Item {
  agreement_id: number;
  worker: string;
  c_agreed: Uint8Array;
  status: number;
  c_transfer?: Uint8Array | null;
  delta?: Uint8Array | null;
  settled_at: bigint;
}

export interface Deployment {
  profile: string;
  network: { name: string; rpc: string; passphrase: string; protocol: number };
  reclaim_delay_secs: number;
  contracts: { underlying: string; underlying_kind: string; verifier: string; auditors: string; token: string; factory: string };
  wasm_hashes: Record<string, string>;
  verification_keys_sha256: Record<string, string>;
  auditor0_public_key: string;
  /** For a Stellar Asset Contract underlying: the classic asset it was derived from, and what the chain reported. */
  underlying_asset?: { code: string; issuer: string; symbol: string; decimals: number };
}

/** SealedTerms as the contract's struct argument. */
export function sealedTermsScVal(s: SealedTerms): xdr.ScVal {
  // A contracttype struct is a map with symbol keys (sorted by the encoder).
  const b = (x: Uint8Array) => Buffer.from(x);
  return nativeToScVal(
    { nonce: b(toBytes32(s.nonce)), r_o: b(pointBytes(s.rO)), sealed_r: b(toBytes32(s.sealedR)), sealed_v: b(toBytes32(s.sealedV)) },
    { type: { nonce: ["symbol", "bytes"], r_o: ["symbol", "bytes"], sealed_r: ["symbol", "bytes"], sealed_v: ["symbol", "bytes"] } },
  );
}

function sealedTermsFromNative(n: { r_o: Uint8Array; sealed_v: Uint8Array; sealed_r: Uint8Array; nonce: Uint8Array }): SealedTerms {
  const big = (b: Uint8Array) => BigInt("0x" + Buffer.from(b).toString("hex"));
  return { rO: pointFrom(n.r_o), sealedV: big(n.sealed_v), sealedR: big(n.sealed_r), nonce: big(n.nonce) };
}

/** Views and call builders for one PayrollVault. */
export class VaultClient {
  constructor(
    readonly rpc: Rpc,
    readonly id: string,
  ) {}

  private op(fn: string, args: xdr.ScVal[]) {
    return new Contract(this.id).call(fn, ...args);
  }

  // Views
  company = () => this.rpc.view<Company>(this.id, "get_company");
  agreement = (id: number) => this.rpc.view<Agreement>(this.id, "get_agreement", [sc.u32(id)]);
  sealedTerms = async (id: number) => sealedTermsFromNative(await this.rpc.view(this.id, "get_sealed_terms", [sc.u32(id)]));
  run = (period: number) => this.rpc.view<Run>(this.id, "get_run", [sc.u32(period)]);
  /** The run, or null only when the vault confirms it has none (RunNotFound, #15); any other read error is thrown. */
  runOrNull = (period: number): Promise<Run | null> =>
    this.run(period).catch((e) => {
      if (e instanceof TxFailed && e.contractError === 15) return null;
      throw e;
    });
  items = (period: number) => this.rpc.view<Item[]>(this.id, "get_items", [sc.u32(period)]);
  nextPeriod = () => this.rpc.view<number>(this.id, "next_period");
  liveAgreements = () => this.rpc.view<number[]>(this.id, "live_agreements");

  // Calls
  offerOp = (worker: string, cAgreed: Point, sealed: SealedTerms, start: number) =>
    this.op("offer_agreement", [sc.addr(worker), sc.bytes(pointBytes(cAgreed)), sealedTermsScVal(sealed), sc.u32(start)]);
  acceptOp = (id: number, cAgreed: Point) => this.op("accept_agreement", [sc.u32(id), sc.bytes(pointBytes(cAgreed))]);
  openRunOp = (period: number, payBy: bigint) => this.op("open_run", [sc.u32(period), sc.u64(payBy)]);
  fundRunOp = (period: number, total: bigint, rSum: bigint) => this.op("fund_run", [sc.u32(period), sc.i128(total), sc.bytes(toBytes32(rSum))]);
  settleOp = (period: number, id: number, transferData: Uint8Array, delta: bigint) =>
    this.op("settle", [sc.u32(period), sc.u32(id), sc.bytes(transferData), sc.bytes(toBytes32(delta))]);
  releaseOp = (period: number, id: number) => this.op("release_item", [sc.u32(period), sc.u32(id)]);
  reclaimOp = (period: number, id: number, transferData: Uint8Array, delta: bigint) =>
    this.op("reclaim_item", [sc.u32(period), sc.u32(id), sc.bytes(transferData), sc.bytes(toBytes32(delta))]);
  cancelRunOp = (period: number) => this.op("cancel_run", [sc.u32(period)]);
  endAgreementOp = (caller: string, id: number, lastPeriod: number) => this.op("end_agreement", [sc.addr(caller), sc.u32(id), sc.u32(lastPeriod)]);
  declineOp = (id: number) => this.op("decline_agreement", [sc.u32(id)]);

  // v0.2: plans, funding from balance, joins, several offers.
  signPlanOp = (period: number, ids: number[], hashes: Uint8Array[]) =>
    this.op("sign_plan", [sc.u32(period), xdr.ScVal.scvVec(ids.map((i) => sc.u32(i))), xdr.ScVal.scvVec(hashes.map((h) => sc.bytes(h)))]);
  uploadPlanOp = (uploads: xdr.ScVal[]) => this.op("upload_plan", [xdr.ScVal.scvVec(uploads)]);
  checkPlanOp = (n: number) => this.op("check_plan", [sc.u32(n)]);
  payPlanOp = (n: number) => this.op("pay_plan", [sc.u32(n)]);
  discardPlanOp = (caller: string) => this.op("discard_plan", [sc.addr(caller)]);
  commitFundingOp = (period: number, total: bigint, rSum: bigint) => this.op("commit_funding", [sc.u32(period), sc.i128(total), sc.bytes(toBytes32(rSum))]);
  fundFromBalanceOp = (period: number) => this.op("fund_from_balance", [sc.u32(period)]);
  sweepSurplusOp = (amount: bigint) => this.op("sweep_surplus", [sc.i128(amount)]);
  requestJoinOp = (worker: string, inviteId: Uint8Array) => this.op("request_join", [sc.addr(worker), sc.bytes(inviteId)]);
  offerAgreementsOp = (offers: xdr.ScVal[]) => this.op("offer_agreements", [xdr.ScVal.scvVec(offers)]);

  /** The plan, or null if none exists. */
  plan = async () => {
    try {
      return await this.rpc.view<import("./plan.ts").Plan>(this.id, "get_plan");
    } catch (e) {
      // #24: no plan. MissingValue: a 0.1 vault, which has no plans at all.
      if (/Error\(Contract, #24\)|MissingValue/.test(String((e as Error).message))) return null;
      throw e;
    }
  };
  commitment = async (period: number) => {
    try {
      return await this.rpc.view<import("./plan.ts").Commitment>(this.id, "get_commitment", [sc.u32(period)]);
    } catch (e) {
      if (/Error\(Contract, #33\)|MissingValue/.test(String((e as Error).message))) return null;
      throw e;
    }
  };
  surplus = () => this.rpc.view<bigint>(this.id, "get_surplus");
  joins = (inviteId: Uint8Array) => this.rpc.view<string[]>(this.id, "get_joins", [sc.bytes(inviteId)]);
  checks = () => this.rpc.view<{ verifier: string; auditors: string; addr_f: Uint8Array }>(this.id, "get_checks");

  send(signer: Signer, op: xdr.Operation, label: string) {
    return this.rpc.send(signer, op, label);
  }
}

/** Views and call builders for the PaydayFactory. */
export class FactoryClient {
  constructor(
    readonly rpc: Rpc,
    readonly id: string,
  ) {}

  vaultAddress = (employer: string, salt: Uint8Array) =>
    this.rpc.view<string>(this.id, "vault_address", [sc.addr(employer), sc.bytes(salt)]);
  isCompany = (vault: string) => this.rpc.view<boolean>(this.id, "is_company", [sc.addr(vault)]);
  nextAuditorId = () => this.rpc.view<number>(this.id, "next_auditor_id");
  config = () => this.rpc.view<{ token: string; usdc: string; auditors: string; vault_wasm: Uint8Array; reclaim_delay_secs: bigint }>(this.id, "config");
  factoryChecks = () => this.rpc.view<{ verifier: string; addr_f: Uint8Array }>(this.id, "checks");
  auditorOf = (account: string) => this.rpc.view<number | null | undefined>(this.id, "auditor_of", [sc.addr(account)]);
  registerAuditorOp = (account: string, point: Point) => new Contract(this.id).call("register_auditor", sc.addr(account), sc.bytes(pointBytes(point)));
  joinOp = (worker: string, vault: string, inviteId: Uint8Array, auditorPoint: Point, registerData: Uint8Array) =>
    new Contract(this.id).call("join", sc.addr(worker), sc.addr(vault), sc.bytes(inviteId), sc.bytes(pointBytes(auditorPoint)), sc.bytes(registerData));

  createCompanyOp(employer: string, salt: Uint8Array, name: string, auditorPoint: Point, registerData: Uint8Array) {
    return new Contract(this.id).call(
      "create_company",
      sc.addr(employer),
      sc.bytes(salt),
      sc.str(name),
      sc.bytes(pointBytes(auditorPoint)),
      sc.bytes(registerData),
    );
  }

  /**
   * Submits `create_company` for the vault at `vaultAddress(employer, salt)`.
   *
   * Every company takes the next id from the factory's shared auditor counter,
   * and the auditor registry entry for that id is the only footprint key that
   * depends on it. Two calls simulated against the same ledger state therefore
   * conflict, and the later one fails on chain. After such a failure is final,
   * this waits a random 1 to 3 seconds, simulates again and rebuilds the
   * transaction with the registry entries for the next `RETRY_IDS` ids in its
   * footprint, so calls retried together no longer conflict. It resubmits with
   * the same salt, so the same vault address: a retry cannot create a second
   * company. At most `attempts` submissions in total; any other failure is
   * thrown at once.
   */
  async createCompany(
    signer: Signer,
    a: { employer: string; salt: Uint8Array; name: string; auditorPoint: Point; registerData: Uint8Array },
    opts: { attempts?: number; delayMs?: () => number; onRetry?: (attempt: number) => void } = {},
  ): Promise<Sent & { attempts: number }> {
    const vault = await this.vaultAddress(a.employer, a.salt);
    const op = this.createCompanyOp(a.employer, a.salt, a.name, a.auditorPoint, a.registerData);
    return this.retryOnCounter(signer, op, "create_company", () => this.isCompany(vault), opts);
  }

  /**
   * Submits `join`. It takes the next id from the same shared counter as
   * `create_company`, so two joins (or a join and a new company) built against
   * the same ledger state conflict; the same retry applies. A retry cannot
   * register twice: the worker's own auditor key can exist only once.
   */
  async join(
    signer: Signer,
    a: { worker: string; vault: string; inviteId: Uint8Array; auditorPoint: Point; registerData: Uint8Array },
    opts: { attempts?: number; delayMs?: () => number; onRetry?: (attempt: number) => void } = {},
  ): Promise<Sent & { attempts: number }> {
    const op = this.joinOp(a.worker, a.vault, a.inviteId, a.auditorPoint, a.registerData);
    return this.retryOnCounter(signer, op, "join", async () => (await this.auditorOf(a.worker)) != null, opts);
  }

  private async retryOnCounter(
    signer: Signer,
    op: xdr.Operation,
    label: string,
    done: () => Promise<boolean>,
    opts: { attempts?: number; delayMs?: () => number; onRetry?: (attempt: number) => void },
  ): Promise<Sent & { attempts: number }> {
    const attempts = opts.attempts ?? 8;
    let tries = 0;
    // Random, growing delays spread out the next attempts of everyone who lost the same id.
    const delayMs = opts.delayMs ?? (() => 500 + Math.random() * 1500 * Math.min(4, ++tries));
    let auditors: string | undefined;
    for (let attempt = 1; ; attempt++) {
      const expectedId = await this.nextAuditorId();
      const widen = auditors ? (d: SorobanDataBuilder) => widenAuditorFootprint(d, auditors!, expectedId) : undefined;
      try {
        return { ...(await this.rpc.send(signer, op, label, widen)), attempts: attempt };
      } catch (e) {
        if (!(await this.isCounterConflict(e, done, expectedId))) throw e;
        if (attempt >= attempts) {
          throw new TxFailed(
            `${label}: ${label === "join" ? "many people are joining: " : ""}others took the next auditor id at the same moment ${attempts} times in a row; nothing was created, try again`,
            (e as TxFailed).hash,
            undefined,
            "FAILED",
          );
        }
        auditors ??= (await this.config()).auditors;
        opts.onRetry?.(attempt + 1);
        await new Promise((r) => setTimeout(r, delayMs()));
      }
    }
  }

  /** True iff `e` is a final on-chain failure caused by someone else taking auditor id `expectedId` first. */
  private async isCounterConflict(e: unknown, done: () => Promise<boolean>, expectedId: number): Promise<boolean> {
    if (!(e instanceof TxFailed) || e.status !== "FAILED" || !e.hash) return false;
    if (await done()) return false;
    if ((await this.nextAuditorId()) <= expectedId) return false;
    const diag = await this.rpc.diagnostics(e.hash);
    // The signed authorisation names the auditor id the simulation saw; when
    // another join took it first, the call no longer matches it (InvalidAction).
    const authMismatch = /invalid_action/.test(diag) && /"register"/.test(diag);
    return diag === "[]" || authMismatch || (/outside of the footprint/.test(diag) && /register_key/.test(diag));
  }
}

/** How many auditor ids a retried `create_company` covers in its footprint. */
export const RETRY_IDS = 8;

/**
 * Adds the auditor registry entries for ids `firstId .. firstId + RETRY_IDS - 1`
 * to the read-write footprint, with a margin on instructions, write bytes and
 * resource fee: a retry measured 160 more write bytes than its simulation.
 * The network returns any unused refundable fee.
 */
function widenAuditorFootprint(d: SorobanDataBuilder, auditors: string, firstId: number): SorobanDataBuilder {
  const rw = d.getReadWrite();
  const have = new Set(rw.map((k) => k.toXDR("base64")));
  for (let id = firstId; id < firstId + RETRY_IDS; id++) {
    const key = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(auditors).toScAddress(),
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Key"), xdr.ScVal.scvU32(id)]),
        durability: xdr.ContractDataDurability.persistent,
      }),
    );
    if (!have.has(key.toXDR("base64"))) rw.push(key);
  }
  const data = d.build() as unknown as {
    resourceFee: unknown;
    resources: { instructions: number; diskReadBytes: number; writeBytes: number };
  };
  const r = data.resources;
  return d
    .setReadWrite(rw)
    .setResources(Math.ceil(r.instructions * 1.05), r.diskReadBytes, r.writeBytes + 1024)
    .setResourceFee((BigInt(String(data.resourceFee)) * 12n) / 10n + 200_000n);
}
