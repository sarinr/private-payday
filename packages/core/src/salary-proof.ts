// Salary proof: a worker shows their own salary to someone they choose.
//
// The file holds the opening (v, r_a) of the worker's agreement commitment
// C_agreed = v·G + r_a·H, and says where to find it on chain. It holds no
// spending key, viewing key or vault key. Because C_agreed is the same for
// every month of the agreement, the file reveals the salary for every month
// the agreement covers, to anyone who gets it, and cannot be taken back.
//
// The checker trusts nothing in the file but the opening: it reads the
// factory, the vault's code, the agreement and that month's roster item from
// chain, and accepts only if every check passes:
//   - the factory is one of this project's known factories, on the file's network;
//   - that factory created the vault, and the vault runs the published code;
//   - the agreement exists and belongs to the named worker;
//   - that month's run has an item for the agreement, for the same worker;
//   - v is a valid salary and v·G + r_a·H equals the item's C_agreed;
//   - the item is paid (Settled).
// It does not prove that whoever shows the file controls the worker account,
// or who the employer is in real life.
import { StrKey } from "@stellar/stellar-sdk";
import { R_MOD, isValidAmount, pointFrom } from "./curve.ts";
import { checkTerms } from "./terms.ts";
import { FactoryClient, ItemStatus, VaultClient, type Deployment } from "./vault.ts";
import { CouldNotCheck, read } from "./verify.ts";
import type { Rpc } from "./chain.ts";

export const SALARY_PROOF_KIND = "payday-salary-proof";
export const SALARY_PROOF_VERSION = 1;
/** Files larger than this are refused before parsing. A real proof is about 600 bytes. */
export const SALARY_PROOF_MAX_BYTES = 4096;

export interface SalaryProof {
  kind: typeof SALARY_PROOF_KIND;
  version: typeof SALARY_PROOF_VERSION;
  /** Network passphrase. */
  network: string;
  factory: string;
  vault: string;
  /** YYYYMM. */
  period: number;
  agreement_id: number;
  worker: string;
  /** Monthly salary in base units of the underlying asset, decimal. */
  v: string;
  /** Blinding value r_a, 64 hex digits. */
  r_a: string;
}

const KEYS = ["kind", "version", "network", "factory", "vault", "period", "agreement_id", "worker", "v", "r_a"] as const;

export function makeSalaryProof(p: Omit<SalaryProof, "kind" | "version" | "v" | "r_a"> & { v: bigint; rA: bigint }): string {
  if (!isValidAmount(p.v)) throw new Error("not a valid salary");
  if (p.rA <= 0n || p.rA >= R_MOD) throw new Error("blinding value out of range");
  const proof: SalaryProof = {
    kind: SALARY_PROOF_KIND,
    version: SALARY_PROOF_VERSION,
    network: p.network,
    factory: p.factory,
    vault: p.vault,
    period: p.period,
    agreement_id: p.agreement_id,
    worker: p.worker,
    v: p.v.toString(),
    r_a: p.rA.toString(16).padStart(64, "0"),
  };
  return JSON.stringify(proof, null, 2) + "\n";
}

const validPeriod = (p: number) => Number.isInteger(p) && Math.floor(p / 100) >= 2000 && Math.floor(p / 100) <= 9999 && p % 100 >= 1 && p % 100 <= 12;

/** Parses an untrusted file. Refuses anything that is not exactly a version-1 salary proof. */
export function parseSalaryProof(text: string): { ok: true; proof: SalaryProof; v: bigint; rA: bigint } | { ok: false; reason: string } {
  if (new TextEncoder().encode(text).length > SALARY_PROOF_MAX_BYTES) return { ok: false, reason: `the file is larger than ${SALARY_PROOF_MAX_BYTES} bytes` };
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return { ok: false, reason: "the file is not JSON" };
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return { ok: false, reason: "the file is not a salary proof" };
  const rec = o as Record<string, unknown>;
  if (rec.kind !== SALARY_PROOF_KIND) return { ok: false, reason: "the file is not a salary proof" };
  if (rec.version !== SALARY_PROOF_VERSION) return { ok: false, reason: "the file has an unknown version" };
  const keys = Object.keys(rec);
  if (keys.length !== KEYS.length || !KEYS.every((k) => keys.includes(k))) return { ok: false, reason: "the file has missing or extra fields" };
  if (typeof rec.network !== "string" || rec.network.length > 100) return { ok: false, reason: "the network is not valid" };
  for (const k of ["factory", "vault"] as const) if (typeof rec[k] !== "string" || !StrKey.isValidContract(rec[k] as string)) return { ok: false, reason: `the ${k} is not a contract address` };
  if (typeof rec.worker !== "string" || !StrKey.isValidEd25519PublicKey(rec.worker)) return { ok: false, reason: "the worker is not an account address" };
  if (typeof rec.period !== "number" || !validPeriod(rec.period)) return { ok: false, reason: "the period is not a YYYYMM month" };
  if (typeof rec.agreement_id !== "number" || !Number.isInteger(rec.agreement_id) || rec.agreement_id < 1 || rec.agreement_id > 0xffffffff) return { ok: false, reason: "the agreement id is not valid" };
  if (typeof rec.v !== "string" || !/^[0-9]{1,40}$/.test(rec.v)) return { ok: false, reason: "the salary is not a whole number" };
  if (typeof rec.r_a !== "string" || !/^[0-9a-f]{64}$/.test(rec.r_a)) return { ok: false, reason: "the blinding value is not 64 hex digits" };
  return { ok: true, proof: rec as unknown as SalaryProof, v: BigInt(rec.v), rA: BigInt("0x" + rec.r_a) };
}

export type SalaryProofResult =
  | {
      result: "PAID";
      worker: string;
      company: { name: string; employer: string; vault: string };
      period: number;
      agreementId: number;
      amount: bigint;
      asset: { symbol: string; decimals: number };
      deployment: string;
    }
  | { result: "MISMATCH"; reason: string }
  | { result: "NOT_PAID"; reason: string }
  | { result: "COULD_NOT_CHECK"; what: string; error: string }
  | { result: "INVALID_FILE"; reason: string };

/** Checks a salary proof file against chain data only. Never throws for bad input or network errors. */
export async function checkSalaryProof(r: Rpc, deps: Deployment[], text: string): Promise<SalaryProofResult> {
  const parsed = parseSalaryProof(text);
  if (!parsed.ok) return { result: "INVALID_FILE", reason: parsed.reason };
  const { proof: p, v, rA } = parsed;
  const mismatch = (reason: string): SalaryProofResult => ({ result: "MISMATCH", reason });
  const dep = deps.find((d) => d.network.passphrase === p.network && d.contracts.factory === p.factory);
  if (!dep) return mismatch("the file names a factory that is not one of this project's, or another network");
  try {
    const f = new FactoryClient(r, dep.contracts.factory);
    const vc = new VaultClient(r, p.vault);
    const [isCompany, code] = await Promise.all([
      read("the factory's company list", () => f.isCompany(p.vault)),
      read("the vault's code", () => r.contractWasmHash(p.vault)),
    ]);
    if (isCompany !== true) return mismatch("that factory did not create the vault");
    if (code !== dep.wasm_hashes.payday_vault) return mismatch("the vault does not run the published code");
    const agreement = await read(`agreement ${p.agreement_id}`, () => vc.agreement(p.agreement_id));
    if (!agreement) return mismatch("the vault has no such agreement");
    if (agreement.worker !== p.worker) return mismatch("the agreement belongs to another worker");
    const items = await read(`the run for ${p.period}`, () => vc.items(p.period));
    if (!items) return { result: "NOT_PAID", reason: "there is no payroll run for that month yet" };
    const item = items.find((i) => i.agreement_id === p.agreement_id);
    if (!item) return mismatch("that month's payroll has no item for this agreement");
    if (item.worker !== p.worker) return mismatch("that month's item belongs to another worker");
    if (!checkTerms(pointFrom(item.c_agreed), v, rA)) return mismatch("the amount does not open the agreed salary on chain");
    if (item.status !== ItemStatus.Settled) return { result: "NOT_PAID", reason: "the salary matches, but this month's item is not paid yet" };
    const company = await read("the vault", () => vc.company());
    if (!company) return mismatch("the vault has no company");
    const [symbol, decimals] = await Promise.all([
      read("the asset's symbol", () => r.view<string>(company.usdc, "symbol")),
      read("the asset's decimals", () => r.view(company.usdc, "decimals")),
    ]);
    return {
      result: "PAID",
      worker: p.worker,
      company: { name: company.name, employer: company.employer, vault: p.vault },
      period: p.period,
      agreementId: p.agreement_id,
      amount: v,
      asset: { symbol: String(symbol ?? ""), decimals: Number(decimals ?? 7) },
      deployment: dep.profile,
    };
  } catch (e) {
    if (e instanceof CouldNotCheck) return { result: "COULD_NOT_CHECK", what: e.what, error: e.error };
    throw e;
  }
}
