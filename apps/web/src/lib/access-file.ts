// The auditor access file: what a company's auditor needs to read its payments, encrypted with a
// password. It holds the company auditor key and public events; never a key that can move money.
import type { Deployment, PaymentRecord, Rpc } from "@payday/core";
import { FactoryClient, VaultClient, auditorKey, pointBytes } from "@payday/core";
import { H, scalarMul } from "stellar-confidential-token-sdk";
import { sameBytes } from "./keys.ts";
import { fromJson, openWith, sealWith, toJson } from "./keep.ts";

export interface AccessFile {
  kind: "payday-auditor-access";
  version: 1;
  network: string;
  factory: string;
  vault: string;
  token: string;
  company: string;
  auditorId: number;
  /** The company auditor secret, hex. It decrypts every payment of the vault and signs nothing. */
  auditorKey: string;
  records: PaymentRecord[];
}
interface Outer {
  kind: "payday-auditor-access";
  version: 1;
  kdf: { name: "PBKDF2-SHA256"; iterations: number; salt: string };
  sealed: string;
}

export const MIN_PASSWORD = 12;
const ITERATIONS = 600_000;
const MAX_BYTES = 8_000_000;
export class AccessRefused extends Error {}

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function passwordKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const raw = await crypto.subtle.importKey("raw", new TextEncoder().encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: salt as unknown as ArrayBuffer, iterations }, raw, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function writeAccessFile(f: Omit<AccessFile, "kind" | "version">, password: string): Promise<string> {
  if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters.`);
  // Field by field, so nothing else the caller holds can end up in the file.
  const body: AccessFile = {
    kind: "payday-auditor-access", version: 1, network: f.network, factory: f.factory, vault: f.vault, token: f.token, company: f.company, auditorId: f.auditorId, auditorKey: f.auditorKey,
    records: f.records.map((r) => ({ settled: r.settled, transfer: r.transfer })),
  };
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const outer: Outer = { kind: body.kind, version: 1, kdf: { name: "PBKDF2-SHA256", iterations: ITERATIONS, salt: b64(salt) }, sealed: await sealWith(await passwordKey(password, salt, ITERATIONS), body) };
  return toJson(outer);
}

/** Decrypts a file and checks its shape. Nothing in it is trusted yet: `checkAccess` asks the chain. */
export async function readAccessFile(text: string, password: string): Promise<AccessFile> {
  let o: Outer;
  try {
    if (text.length > MAX_BYTES) throw new Error();
    o = fromJson<Outer>(text);
    if (o.kind !== "payday-auditor-access") throw new Error();
  } catch {
    throw new AccessRefused("This is not an auditor access file.");
  }
  if (o.version !== 1) throw new AccessRefused("This file is from a newer version of Private Payday.");
  if (o.kdf?.name !== "PBKDF2-SHA256" || !(o.kdf.iterations >= 100_000 && o.kdf.iterations <= 5_000_000) || typeof o.kdf.salt !== "string" || typeof o.sealed !== "string") throw new AccessRefused("This is not an auditor access file.");
  let f: AccessFile | null = null;
  try {
    f = await openWith<AccessFile>(await passwordKey(password, unb64(o.kdf.salt), o.kdf.iterations), o.sealed);
  } catch {
    f = null;
  }
  if (!f) throw new AccessRefused("The password is wrong, or the file was changed.");
  if (f.kind !== "payday-auditor-access" || f.version !== 1 || !/^[0-9a-f]{1,64}$/.test(String(f.auditorKey)) || !/^C[A-Z2-7]{55}$/.test(String(f.vault)) || !Array.isArray(f.records)) throw new AccessRefused("This is not an auditor access file.");
  return f;
}

export interface Access {
  dep: Deployment;
  vault: string;
  /** The company's name on chain, not the file's. */
  company: string;
  key: bigint;
  records: PaymentRecord[];
}

/**
 * Checks a decrypted file against the chain: one of our deployments, a vault its factory created, and a
 * key that belongs to the auditor point registered for that company. A read error is thrown as it is.
 */
export async function checkAccess(rpc: Rpc, f: AccessFile, deployments: Deployment[]): Promise<Access> {
  const nets = deployments.filter((d) => d.network.passphrase === f.network);
  if (!nets.length) throw new AccessRefused("This file is for another network.");
  const dep = nets.find((d) => d.contracts.factory === f.factory && d.contracts.token === f.token);
  if (!dep || !(await new FactoryClient(rpc, dep.contracts.factory).isCompany(f.vault))) throw new AccessRefused("This company was not created by Private Payday.");
  const co = await new VaultClient(rpc, f.vault).company();
  const point = pointBytes(scalarMul(BigInt(`0x${f.auditorKey}`), H));
  const registered = pointBytes(await auditorKey(rpc, dep.contracts.auditors, Number(co.auditor_id)));
  if (co.token !== dep.contracts.token || Number(co.auditor_id) !== Number(f.auditorId) || !sameBytes(point, registered)) throw new AccessRefused("The key in this file is not this company's auditor key.");
  return { dep, vault: f.vault, company: co.name, key: BigInt(`0x${f.auditorKey}`), records: f.records };
}
