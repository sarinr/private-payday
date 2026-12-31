// The token's rules for one vault, on a fake RPC that forgets events before `oldest`.
import { Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { H, buildTransferWitness, deriveKeys, randomScalar, scalarMul, type KeyPair } from "stellar-confidential-token-sdk";
import { addModQ, commit, pointBytes, toBytes32 } from "../src/curve.ts";
import { sc, type Rpc } from "../src/chain.ts";
import { readVaultState, type SavedVaultState } from "../src/history.ts";
import type { Opening } from "../src/payment.ts";

const TOKEN = "CAFTMQXR6NSSK4J5Y744M5JURXCSLD7PQCNMC2F7OABUDYKLYOYU4PQW";
export const VAULT = "CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS";
const S = Keypair.random().publicKey();
const W = Keypair.random().publicKey();
const stranger = deriveKeys(randomScalar(), 0x77n);
const worker = deriveKeys(randomScalar(), 0x77n);
const kAud = scalarMul(randomScalar(), H);
const sym = xdr.ScVal.scvSymbol;
const FIELDS = { b_tilde: "bTilde", b_tilde_aud_s: "bAudS", r_tilde_aud_r: "rAudR", r_tilde_aud_s: "rAudS", sigma: "sigma", v_tilde: "vTilde", v_tilde_aud_r: "vAudR", v_tilde_aud_s: "vAudS" } as const;

/** The true openings are kept beside the events. */
export class Chain {
  /** Requests for events: how much of the past was read. */
  asked = 0;
  constructor(readonly keys: KeyPair = deriveKeys(randomScalar(), 0x77n)) {}
  ledger = 0;
  oldest = 1;
  spendable: Opening = { v: 0n, r: 0n };
  receiving: Opening = { v: 0n, r: 0n };
  events: { txHash: string; ledger: number; contractId: string; topic: xdr.ScVal[]; value: xdr.ScVal }[] = [];
  private emit(topic: xdr.ScVal[], value: xdr.ScVal) {
    this.events.push({ txHash: `t${this.ledger}`, ledger: this.ledger, contractId: TOKEN, topic, value });
  }
  private transfer(w: ReturnType<typeof buildTransferWitness>, from: string, to: string) {
    const f = Object.fromEntries(Object.entries(FIELDS).map(([k, p]) => [k, Buffer.from(toBytes32(w.payload[p]))]));
    const v = { ...f, r_e_point: Buffer.from(pointBytes(w.payload.rE)) };
    this.emit([sym("transfer"), sc.addr(from), sc.addr(to)], nativeToScVal(v, { type: Object.fromEntries(Object.keys(v).map((k) => [k, ["symbol", "bytes"]])) }));
  }
  deposit(amount: bigint, from = S) {
    this.ledger++;
    this.emit([sym("deposit"), sc.addr(from), sc.addr(VAULT)], nativeToScVal({ amount }, { type: { amount: ["symbol", "i128"] } }));
    this.receiving = { v: this.receiving.v + amount, r: this.receiving.r };
  }
  sendIn(amount: bigint) {
    this.ledger++;
    const w = buildTransferWitness({ keys: stranger, v: 1000n, r: 5n, amount, pvkB: this.keys.PVK, kAudR: kAud, kAudS: kAud });
    this.transfer(w, S, VAULT);
    this.receiving = { v: this.receiving.v + amount, r: addModQ(this.receiving.r, w.recipientView.rTransfer) };
  }
  fund(total: bigint) {
    this.deposit(total, VAULT);
    this.emit([sym("merge"), sc.addr(VAULT)], xdr.ScVal.scvVoid());
    this.spendable = { v: this.spendable.v + this.receiving.v, r: addModQ(this.spendable.r, this.receiving.r) };
    this.receiving = { v: 0n, r: 0n };
  }
  /** Pays from the opening a reader found, as the employer's page does. */
  pay(from: Opening, amount: bigint): Opening {
    this.ledger++;
    const w = buildTransferWitness({ keys: this.keys, v: from.v, r: from.r, amount, pvkB: worker.PVK, kAudR: kAud, kAudS: kAud });
    this.transfer(w, VAULT, W);
    this.spendable = { v: w.next.v, r: w.next.r };
    return this.spendable;
  }
  get rpc(): Rpc {
    const pt = (o: Opening) => pointBytes(commit(o.v, o.r));
    return {
      view: async () => ({ spending_public_key: pointBytes(this.keys.Y), viewing_public_key: pointBytes(this.keys.PVK), spendable_commitment: pt(this.spendable), receiving_commitment: pt(this.receiving), auditor_id: 1 }),
      server: {
        getHealth: async () => ({ oldestLedger: this.oldest, latestLedger: this.ledger }),
        getEvents: async (q: { startLedger?: number }) => (this.asked++, { events: this.events.filter((e) => e.ledger >= Math.max(q.startLedger ?? 0, this.oldest)), latestLedger: this.ledger, cursor: undefined }),
      },
    } as unknown as Rpc;
  }
  read = (saved?: SavedVaultState | null, candidates?: Opening[]) => readVaultState(this.rpc, TOKEN, VAULT, this.keys.vk, saved, candidates);
}
