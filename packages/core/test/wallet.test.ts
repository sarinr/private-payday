// Worker payment decryption and vault state recovery, on events encoded the
// way the token emits them, from real SDK transfer witnesses.
import { Address, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { buildTransferWitness, deriveKeys, randomScalar, scalarMul, H } from "stellar-confidential-token-sdk";
import { check } from "./harness.ts";
import { commit, pointBytes, toBytes32 } from "../src/curve.ts";
import { incomingPayments, paymentsOpen, receivingOpening, recoverVaultState } from "../src/wallet.ts";
import type { SavedEvent } from "../src/verify.ts";

const TOKEN = "CAFTMQXR6NSSK4J5Y744M5JURXCSLD7PQCNMC2F7OABUDYKLYOYU4PQW";
const VAULT = "CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS";
const W = Keypair.random().publicKey();
const b64 = (v: xdr.ScVal) => (v as unknown as { toXDR(f: string): string }).toXDR("base64");
const addr = (a: string) => b64(new Address(a).toScVal());
const bytes = (b: Uint8Array) => Buffer.from(b);

const vault = deriveKeys(randomScalar(), 0x77n);
const worker = deriveKeys(randomScalar(), 0x77n);
const kAud = scalarMul(randomScalar(), H);

function deposit(amount: bigint, ledger: number): SavedEvent {
  return { txHash: `d${ledger}`, ledger, contractId: TOKEN, topics: [b64(xdr.ScVal.scvSymbol("deposit")), addr(VAULT), addr(VAULT)], data: b64(nativeToScVal({ amount }, { type: { amount: ["symbol", "i128"] } })) };
}
const merge = (ledger: number): SavedEvent => ({ txHash: `d${ledger}`, ledger, contractId: TOKEN, topics: [b64(xdr.ScVal.scvSymbol("merge")), addr(VAULT)], data: b64(xdr.ScVal.scvVoid()) });
function transferEvent(w: ReturnType<typeof buildTransferWitness>, to: string, ledger: number): SavedEvent {
  const p = w.payload;
  const f = (x: bigint) => bytes(toBytes32(x));
  const data = nativeToScVal(
    { b_tilde: f(p.bTilde), b_tilde_aud_s: f(p.bAudS), r_e_point: bytes(pointBytes(p.rE)), r_tilde_aud_r: f(p.rAudR), r_tilde_aud_s: f(p.rAudS), sigma: f(p.sigma), v_tilde: f(p.vTilde), v_tilde_aud_r: f(p.vAudR), v_tilde_aud_s: f(p.vAudS) },
    { type: Object.fromEntries(["b_tilde", "b_tilde_aud_s", "r_e_point", "r_tilde_aud_r", "r_tilde_aud_s", "sigma", "v_tilde", "v_tilde_aud_r", "v_tilde_aud_s"].map((k) => [k, ["symbol", "bytes"]])) },
  );
  return { txHash: `t${ledger}`, ledger, contractId: TOKEN, topics: [b64(xdr.ScVal.scvSymbol("transfer")), addr(VAULT), addr(to)], data: b64(data) };
}

// Vault funded with 10,000 units, pays the worker twice, is funded again, pays once more.
const funded1 = 10_000_0000000n;
const w1 = buildTransferWitness({ keys: vault, v: funded1, r: 0n, amount: 1_500_0000000n, pvkB: worker.PVK, kAudR: kAud, kAudS: kAud });
const w2 = buildTransferWitness({ keys: vault, v: w1.next.v, r: w1.next.r, amount: 2_250_0000000n, pvkB: worker.PVK, kAudR: kAud, kAudS: kAud });
const funded2 = 3_000_0000000n;
const w3 = buildTransferWitness({ keys: vault, v: w2.next.v + funded2, r: w2.next.r, amount: 4_000_0000000n, pvkB: worker.PVK, kAudR: kAud, kAudS: kAud });
const events = [deposit(funded1, 1), merge(1), transferEvent(w1, W, 2), transferEvent(w2, W, 3), deposit(funded2, 4), merge(4), transferEvent(w3, W, 5)];

const pays = incomingPayments(events, TOKEN, W, worker.vk);
check("worker decrypts three payments", pays.length === 3);
check("worker decrypts the exact amounts", pays.map((p) => p.amount).join() === [1_500_0000000n, 2_250_0000000n, 4_000_0000000n].join());
check("worker recovers each r_transfer", pays.every((p, i) => p.rTransfer === [w1, w2, w3][i]!.recipientView.rTransfer));
const receiving = [w1, w2, w3].map((w) => w.payload.cTransfer).reduce((a, b) => a.add(b));
check("decrypted payments open the receiving commitment", paymentsOpen(pays, receiving));
check("a wrong key opens nothing", incomingPayments(events, TOKEN, W, deriveKeys(randomScalar(), 0x77n).vk).every((p) => p.amount !== 1_500_0000000n));
check("receivingOpening sums amounts", receivingOpening(pays).v === 7_750_0000000n);

const rec = recoverVaultState(events, TOKEN, VAULT, vault.vk);
check("vault state recovered from events equals the witness chain", rec.v === w3.next.v && rec.r === w3.next.r);
check("recovered state opens the expected spendable commitment", commit(rec.v, rec.r).equals(w3.next.cSpend));
const midway = recoverVaultState(events.slice(0, 6), TOKEN, VAULT, vault.vk);
check("after a later deposit: last transfer's balance + deposit, same r", midway.v === w2.next.v + funded2 && midway.r === w2.next.r);
check("a deposit that is not merged is not spendable", recoverVaultState(events.slice(0, 1), TOKEN, VAULT, vault.vk).v === 0n);
check("before any transfer: (deposits, 0)", recoverVaultState(events.slice(0, 2), TOKEN, VAULT, vault.vk).v === funded1);
