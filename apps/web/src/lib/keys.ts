// Hidden-amount keys from one signed message, split by label with HKDF-SHA256.
// The signature and the keys stay in memory: never stored, logged or sent.
import { newAccountKeys } from "@payday/core";
import type { KeyPair } from "stellar-confidential-token-sdk";
import { NETWORK_PASSPHRASE } from "./wallet.ts";

/** Grumpkin group order q. Every derived scalar is reduced modulo q. */
const Q = 0x30644e72e131a029b85045b68181585d97816a916871ca8d3c208c16d87cfd47n;
/** BN254 scalar modulus: commitments' blinding values must be below it. */
export const R_MOD = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n;
export const KEY_MESSAGE_VERSION = 1;
export const SIGN_WARNING = "This creates your private payday keys. Only sign this message on private-payday.pages.dev.";

/** The one message a wallet signs. It names the app, network, token, purpose and version. */
export function keyMessage(token: string): string {
  return [
    "Private Payday: create my private payday keys",
    "App: private-payday.pages.dev",
    `Network: ${NETWORK_PASSPHRASE}`,
    `Token contract: ${token}`,
    "Purpose: keys for hidden salary amounts, my private balance and payroll vaults",
    `Version: ${KEY_MESSAGE_VERSION}`,
    "Only sign this on private-payday.pages.dev.",
  ].join("\n");
}

const enc = new TextEncoder();

async function hkdf(ikm: Uint8Array, info: string, bytes = 64): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm as unknown as ArrayBuffer, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode("private-payday/keys/v1") as unknown as ArrayBuffer, info: enc.encode(info) as unknown as ArrayBuffer },
    key,
    bytes * 8,
  );
  return new Uint8Array(bits);
}

const toBig = (b: Uint8Array) => BigInt("0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""));

/** A nonzero scalar below q from 64 derived bytes (bias below 2^-250). */
async function scalar(ikm: Uint8Array, label: string): Promise<bigint> {
  const s = toBig(await hkdf(ikm, label)) % Q;
  return s === 0n ? 1n : s;
}

/** Everything one wallet's signature yields. Kept in memory only. */
export class WalletKeys {
  private constructor(
    private readonly ikm: Uint8Array,
    readonly token: string,
  ) {}

  /** From the signature bytes (the wallet's base64 or hex output decoded). */
  static async from(signature: Uint8Array, token: string): Promise<WalletKeys> {
    return new WalletKeys(new Uint8Array(signature), token);
  }

  /** The person's own confidential account keys. */
  async account(): Promise<KeyPair> {
    return newAccountKeys(this.token, await scalar(this.ikm, "account"));
  }

  /** The person's own auditor secret: only they can read their own spending. */
  auditor(): Promise<bigint> {
    return scalar(this.ikm, "auditor");
  }

  /** The salt of the employer's n-th company: the vault address follows from it. */
  async companySalt(n: number): Promise<Uint8Array> {
    return (await hkdf(this.ikm, `company-salt:${n}`, 32)).slice(0, 32);
  }

  /** The vault's spending keys, bound to the vault address. */
  async vault(vault: string): Promise<KeyPair> {
    return newAccountKeys(this.token, await scalar(this.ikm, `vault:${vault}`));
  }

  /**
   * The blinding value r_a of an offer: the employer can rebuild it in any browser by typing the salary. `earlier`
   * is how many agreements the worker already has in the vault. Two amounts must never share an r_a, not even in a
   * failed transaction: the difference of their commitments would give away the difference of the amounts.
   */
  agreementBlind(vault: string, worker: string, earlier: number, v: bigint): Promise<bigint> {
    return this.blind(`agreement-blind:v2:${vault}:${worker}:${earlier}:${v}`);
  }

  /** Up to v0.3.0, one r_a per worker. Only opens agreements made then: never for a new offer. */
  oldAgreementBlind(vault: string, worker: string): Promise<bigint> {
    return this.blind(`agreement-blind:${vault}:${worker}`);
  }

  /** Below the BN254 scalar modulus, as offers need. */
  private async blind(label: string): Promise<bigint> {
    const r = toBig(await hkdf(this.ikm, label)) % R_MOD;
    return r === 0n ? 1n : r;
  }

  /** AES-GCM key that encrypts this browser's copy of a vault's salaries (never stored itself). */
  async storeKey(vault: string): Promise<CryptoKey> {
    const raw = await hkdf(this.ikm, `salary-store:${vault}`, 32);
    return crypto.subtle.importKey("raw", raw as unknown as ArrayBuffer, "AES-GCM", false, ["encrypt", "decrypt"]);
  }

  /** The company auditor secret for a vault. */
  companyAuditor(vault: string): Promise<bigint> {
    return scalar(this.ikm, `company-auditor:${vault}`);
  }
}

/** Decodes a wallet's signed message (base64, or hex) into bytes. */
export function signatureBytes(signed: string | Uint8Array): Uint8Array {
  if (signed instanceof Uint8Array) return signed;
  if (/^[0-9a-f]+$/i.test(signed) && signed.length % 2 === 0) return Uint8Array.from(signed.match(/../g)!.map((h) => parseInt(h, 16)));
  return Uint8Array.from(atob(signed), (c) => c.charCodeAt(0));
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
