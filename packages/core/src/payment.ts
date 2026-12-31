// Building a matched payment. The vault is the sender: its spending key
// builds an OpenZeppelin transfer witness, the prover makes a keccak, non-zk
// UltraHonk proof (the only kind the on-chain verifier accepts), and
// `delta = (r_t − r_a) mod q` is published.
import {
  addressToField,
  buildRegisterWitness,
  buildTransferWitness,
  deriveKeys,
  encodeRegisterData,
  encodeTransferData,
  randomScalar,
  type CircuitProver,
  type KeyPair,
} from "stellar-confidential-token-sdk";
import { checkMatch, commit, pointFrom, subModQ, type Point } from "./curve.ts";
import { Rpc, TxFailed, sc } from "./chain.ts";

/** Spendable opening of the vault's confidential balance. */
export interface Opening {
  v: bigint;
  r: bigint;
}

export interface Payment {
  transferData: Uint8Array;
  delta: bigint;
  cTransfer: Point;
  /** The vault's spendable opening after this payment lands. */
  next: Opening;
}

export interface Provers {
  register: CircuitProver;
  transfer: CircuitProver;
  /** Needed only to withdraw. */
  withdraw?: CircuitProver;
}

/** The prover could not download its setup file from crs.aztec.network. */
export class ProverSetupError extends Error {}

/**
 * bb.js downloads its setup file (CRS) from crs.aztec.network on first use.
 * A network failure there surfaces as an opaque error; name it.
 */
async function prove(prover: CircuitProver, inputs: Record<string, string>) {
  try {
    return await prover.prove(inputs);
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (/crs|fetch|network|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|getaddrinfo/i.test(msg)) {
      throw new ProverSetupError(
        `The prover could not load its setup file from crs.aztec.network (${msg}). ` +
          "Check the network connection, or whether a firewall blocks crs.aztec.network, and run again.",
      );
    }
    throw e;
  }
}

/** Keys for a confidential account bound to `token`, from a 32-byte random root. */
export function newAccountKeys(token: string, root: bigint = randomScalar()): KeyPair {
  return deriveKeys(root, addressToField(token));
}

/** XDR bytes of the token's `RegisterData` envelope for `account`, with a real proof. */
export async function buildRegistration(provers: Provers, keys: KeyPair, account: string): Promise<Uint8Array> {
  const w = buildRegisterWitness(keys, account);
  const p = await prove(provers.register, w.inputs);
  return new Uint8Array(encodeRegisterData(w, p.proof).bytes());
}

export interface PaymentInput {
  vaultKeys: KeyPair;
  state: Opening;
  /** The amount to send. Equal to the agreed salary for an honest payment. */
  amount: bigint;
  /** The agreement's blinding value r_a. */
  rA: bigint;
  workerPvk: Point;
  auditorRecipient: Point;
  auditorSender: Point;
}

/**
 * Builds a payment with a fresh random sigma (and so a fresh r_t). Never
 * reuse a sigma: two transfers with the same sigma share their ephemeral key.
 */
export async function buildPayment(provers: Provers, p: PaymentInput): Promise<Payment> {
  const w = buildTransferWitness({
    keys: p.vaultKeys,
    v: p.state.v,
    r: p.state.r,
    amount: p.amount,
    pvkB: p.workerPvk,
    kAudR: p.auditorRecipient,
    kAudS: p.auditorSender,
    sigma: randomScalar(),
  });
  const proof = await prove(provers.transfer, w.inputs);
  return {
    transferData: new Uint8Array(encodeTransferData(w, proof.proof).bytes()),
    delta: subModQ(w.recipientView.rTransfer, p.rA),
    cTransfer: w.payload.cTransfer,
    next: { v: w.next.v, r: w.next.r },
  };
}

export { checkMatch };

// ---- token and auditor reads -----------------------------------------------

export interface ConfidentialAccount {
  spendingKey: Point;
  viewingKey: Point;
  spendable: Point;
  receiving: Point;
  auditorId: number;
}

/** The token's confidential account for `account`. Throws if it is not registered. */
export async function confidentialAccount(rpc: Rpc, token: string, account: string): Promise<ConfidentialAccount> {
  const a = await rpc.view<Record<string, unknown>>(token, "confidential_balance", [sc.addr(account)]);
  const pt = (k: string) => pointFrom(a[k] as Uint8Array);
  return {
    spendingKey: pt("spending_public_key"),
    viewingKey: pt("viewing_public_key"),
    spendable: pt("spendable_commitment"),
    receiving: pt("receiving_commitment"),
    auditorId: Number(a.auditor_id),
  };
}

/** The account, or null only when the token confirms that it is not registered (#3501); any other read error is thrown. */
export function accountOrNull(rpc: Rpc, token: string, account: string): Promise<ConfidentialAccount | null> {
  return confidentialAccount(rpc, token, account).catch((e) => {
    if (e instanceof TxFailed && e.contractError === 3501) return null;
    throw e;
  });
}

/** An auditor's public key from the auditor registry. */
export async function auditorKey(rpc: Rpc, auditors: string, id: number): Promise<Point> {
  return pointFrom(await rpc.view<Uint8Array>(auditors, "get_key", [sc.u32(id)]));
}

/** Check before proving: the local opening must open the on-chain commitment, or the proof would fail on chain. */
export function opensCommitment(o: Opening, c: Point): boolean {
  return commit(o.v, o.r).equals(c);
}
