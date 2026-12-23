// Grumpkin arithmetic for the match check and the funding check.
//
// Two moduli, never mixed:
//   R_MOD (BN254 scalar field): point coordinates, and the sealed-terms pads.
//   Q     (Grumpkin group order): blinding arithmetic — delta, r_sum.
import {
  FP_MODULUS,
  FR_MODULUS,
  H,
  commit as sdkCommit,
  isIdentity,
  pointFromBytes,
  pointToBytes,
  scalarMul,
  type Point,
} from "stellar-confidential-token-sdk";

export type { Point };

/** Grumpkin group order. Blinding values are reduced modulo Q. */
export const Q: bigint = FP_MODULUS;
/** BN254 scalar field order. Point coordinates live here. */
export const R_MOD: bigint = FR_MODULUS;

/** Salaries are in 7-decimal units, multiples of 10 (USDC on other chains has 6 decimals), below 2^127. */
export const MAX_AMOUNT = (1n << 127n) - 1n;

/** Reduces modulo the Grumpkin group order q (for blinding values). */
export const modQ = (x: bigint): bigint => ((x % Q) + Q) % Q;
export const addModQ = (a: bigint, b: bigint): bigint => modQ(a + b);
export const subModQ = (a: bigint, b: bigint): bigint => modQ(a - b);

/** `v·G + r·H`. */
export function commit(v: bigint, r: bigint): Point {
  return sdkCommit(v, r);
}

function mulH(s: bigint): Point | null {
  return s === 0n ? null : scalarMul(s, H);
}

/** The match check: `C_transfer == C_agreed + delta·H`, with `0 <= delta < q`. */
export function checkMatch(cAgreed: Point, cTransfer: Point, delta: bigint): boolean {
  if (delta < 0n || delta >= Q) return false;
  const dH = mulH(delta);
  return (dH ? cAgreed.add(dH) : cAgreed).equals(cTransfer);
}

/** The funding check: `c_sum == total·G + r_sum·H`. */
export function checkFunding(cSum: Point, total: bigint, rSum: bigint): boolean {
  if (rSum < 0n || rSum >= Q || total <= 0n) return false;
  return commit(total, rSum).equals(cSum);
}

/** Sum of points, or null for an empty list. */
export function sumPoints(points: Point[]): Point | null {
  let acc: Point | null = null;
  for (const p of points) acc = acc ? acc.add(p) : p;
  return acc;
}

/** True for a valid salary: positive, a multiple of 10, below 2^127. */
export const isValidAmount = (v: bigint): boolean => v > 0n && v <= MAX_AMOUNT && v % 10n === 0n;

/** Points as 64 bytes, `be(x) || be(y)`; the identity is 64 zero bytes. */
export const pointBytes = (p: Point): Uint8Array => pointToBytes(p);
export const pointFrom = (b: Uint8Array): Point => pointFromBytes(b);
export const isIdentityPoint = (p: Point): boolean => isIdentity(p);

/** A non-negative integer as 32 big-endian bytes. */
export function toBytes32(x: bigint): Uint8Array {
  if (x < 0n || x >= 1n << 256n) throw new Error("value out of range for 32 bytes");
  const out = new Uint8Array(32);
  let v = x;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

/** Big-endian bytes as an integer. */
export function fromBytes(b: Uint8Array): bigint {
  let v = 0n;
  for (const x of b) v = (v << 8n) | BigInt(x);
  return v;
}

/** Lowercase hex without a prefix. */
export const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** Hex (with or without `0x`) to bytes. */
export function unhex(s: string): Uint8Array {
  const h = s.startsWith("0x") ? s.slice(2) : s;
  if (h.length % 2) throw new Error("odd hex length");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
  return out;
}
