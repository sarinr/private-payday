// Agreement commitments and sealed terms.
//
//   r_a      = uniform in [1, r_mod)
//   C_agreed = v·G + r_a·H
//   e        = random nonzero scalar,  R_o = e·H
//   s        = Poseidon2(13, x(e·PVK_w), y(e·PVK_w))   (OpenZeppelin's ECDH)
//   sealed_v = v   + Poseidon2(TAG_V, s, nonce) mod r_mod
//   sealed_r = r_a + Poseidon2(TAG_R, s, nonce) mod r_mod
//
// The worker recomputes s = Poseidon2(13, vk·R_o) with their viewing secret vk
// (since PVK_w = vk·H), opens (v, r_a) and accepts only if v·G + r_a·H equals
// the C_agreed on chain.
import { H, ecdh, frAdd, frSub, poseidonWithDomain, randomScalar, scalarMul } from "stellar-confidential-token-sdk";
import { R_MOD, commit, isValidAmount, type Point } from "./curve.ts";

export const TAG_V = 0x50500001n;
export const TAG_R = 0x50500002n;

export interface SealedTerms {
  rO: Point;
  sealedV: bigint;
  sealedR: bigint;
  nonce: bigint;
}

export interface AgreementTerms {
  rA: bigint;
  cAgreed: Point;
  sealed: SealedTerms;
}

/** Randomness for sealing, injectable so fixtures are reproducible. Production uses the CSPRNG. */
export interface SealRandomness {
  rA: bigint;
  e: bigint;
  nonce: bigint;
}

function pads(s: bigint, nonce: bigint): [bigint, bigint] {
  return [poseidonWithDomain(TAG_V, [s, nonce]), poseidonWithDomain(TAG_R, [s, nonce])];
}

/** Seals `(v, r_a)` to the worker's viewing key with an ephemeral scalar `e` and a `nonce`. */
export function sealTerms(v: bigint, rA: bigint, workerPvk: Point, e: bigint, nonce: bigint): SealedTerms {
  if (e <= 0n || e >= R_MOD) throw new Error("ephemeral scalar out of range");
  const s = ecdh(e, workerPvk);
  const [pv, pr] = pads(s, nonce);
  return { rO: scalarMul(e, H), sealedV: frAdd(v, pv), sealedR: frAdd(rA, pr), nonce };
}

/** Employer side: choose a fresh r_a, commit, and seal (v, r_a) to the worker. */
export function createAgreementTerms(v: bigint, workerPvk: Point, rnd?: SealRandomness): AgreementTerms {
  if (!isValidAmount(v)) throw new Error("salary must be positive, a multiple of 10 and below 2^127");
  const rA = rnd?.rA ?? randomScalar();
  const e = rnd?.e ?? randomScalar();
  const nonce = rnd?.nonce ?? randomScalar();
  if (rA <= 0n || rA >= R_MOD) throw new Error("r_a out of range");
  return { rA, cAgreed: commit(v, rA), sealed: sealTerms(v, rA, workerPvk, e, nonce) };
}

/** Worker side: open the sealed terms with the worker's viewing secret. */
export function openSealedTerms(sealed: SealedTerms, workerVk: bigint): { v: bigint; rA: bigint } {
  const s = ecdh(workerVk, sealed.rO);
  const [pv, pr] = pads(s, sealed.nonce);
  return { v: frSub(sealed.sealedV, pv), rA: frSub(sealed.sealedR, pr) };
}

/** True iff (v, r_a) opens C_agreed and v is a valid salary. */
export function checkTerms(cAgreed: Point, v: bigint, rA: bigint): boolean {
  return isValidAmount(v) && rA > 0n && rA < R_MOD && commit(v, rA).equals(cAgreed);
}

export type OfferReview = { ok: true; v: bigint; rA: bigint } | { ok: false; reason: string };

/**
 * What the worker app runs before showing an Accept button. It refuses unless
 * the sealed terms open to a valid salary that matches the on-chain commitment.
 */
export function reviewOffer(cAgreed: Point, sealed: SealedTerms, workerVk: bigint): OfferReview {
  let opened: { v: bigint; rA: bigint };
  try {
    opened = openSealedTerms(sealed, workerVk);
  } catch {
    return { ok: false, reason: "sealed terms cannot be opened with this key" };
  }
  if (!checkTerms(cAgreed, opened.v, opened.rA)) {
    return { ok: false, reason: "sealed terms do not match the signed commitment" };
  }
  return { ok: true, ...opened };
}
