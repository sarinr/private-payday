// Strangers send a vault transfers and deposits around funding and paydays: its balance still opens, exactly.
import { Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { H, buildTransferWitness, deriveKeys, randomScalar, scalarMul } from "stellar-confidential-token-sdk";
import { check } from "./harness.ts";
import { addModQ, commit, pointBytes, toBytes32 } from "../src/curve.ts";
import { sc, type Rpc } from "../src/chain.ts";
import { BalanceUnknown, readVaultState, type SavedVaultState } from "../src/history.ts";
import type { Opening } from "../src/payment.ts";

const TOKEN = "CAFTMQXR6NSSK4J5Y744M5JURXCSLD7PQCNMC2F7OABUDYKLYOYU4PQW";
const VAULT = "CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS";
const S = Keypair.random().publicKey();
const W = Keypair.random().publicKey();
const vault = deriveKeys(randomScalar(), 0x77n);
const stranger = deriveKeys(randomScalar(), 0x77n);
const worker = deriveKeys(randomScalar(), 0x77n);
const kAud = scalarMul(randomScalar(), H);
const sym = xdr.ScVal.scvSymbol;
const FIELDS = { b_tilde: "bTilde", b_tilde_aud_s: "bAudS", r_tilde_aud_r: "rAudR", r_tilde_aud_s: "rAudS", sigma: "sigma", v_tilde: "vTilde", v_tilde_aud_r: "vAudR", v_tilde_aud_s: "vAudS" } as const;

/** The token's rules for one vault, with the true openings kept beside the events. */
class Chain {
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
    const w = buildTransferWitness({ keys: stranger, v: 1000n, r: 5n, amount, pvkB: vault.PVK, kAudR: kAud, kAudS: kAud });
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
    const w = buildTransferWitness({ keys: vault, v: from.v, r: from.r, amount, pvkB: worker.PVK, kAudR: kAud, kAudS: kAud });
    this.transfer(w, VAULT, W);
    this.spendable = { v: w.next.v, r: w.next.r };
    return this.spendable;
  }
  get rpc(): Rpc {
    const pt = (o: Opening) => pointBytes(commit(o.v, o.r));
    return {
      view: async () => ({ spending_public_key: pointBytes(vault.Y), viewing_public_key: pointBytes(vault.PVK), spendable_commitment: pt(this.spendable), receiving_commitment: pt(this.receiving), auditor_id: 1 }),
      server: {
        getHealth: async () => ({ oldestLedger: this.oldest, latestLedger: this.ledger }),
        getEvents: async (q: { startLedger?: number }) => ({ events: this.events.filter((e) => e.ledger >= Math.max(q.startLedger ?? 0, this.oldest)), latestLedger: this.ledger, cursor: undefined }),
      },
    } as unknown as Rpc;
  }
  read = (saved?: SavedVaultState | null, candidates?: Opening[]) => readVaultState(this.rpc, TOKEN, VAULT, vault.vk, saved, candidates);
}
const same = (a: Opening | undefined, b: Opening) => !!a && a.v === b.v && a.r === b.r;

for (const [name, extra] of [["transfer", (c: Chain) => c.sendIn(3n)], ["deposit", (c: Chain) => c.deposit(3n)]] as const) {
  const c = new Chain();
  extra(c);
  c.fund(500n);
  const first = await c.read();
  check(`a stranger's ${name} before funding: the balance opens with it`, same(first.state, c.spendable) && first.state.v === 503n);
  extra(c);
  const second = await c.read(first);
  check(`a stranger's ${name} after funding waits apart`, second.state.v === 503n && second.receiving?.v === 3n);
  check("the same without a saved state", same((await c.read()).state, c.spendable));
  const end = c.pay(second.state, 500n);
  extra(c);
  c.fund(500n);
  const next = await c.read(second, [end]);
  check(`a stranger's ${name} between two months: the next month opens`, same(next.state, c.spendable) && next.state.v === 509n && next.receiving?.v === 0n);

  // A state saved by v0.3.0 while the stranger's money was waiting has no "receiving".
  check("a v0.3.0 state opens the next month", same((await c.read({ state: second.state, ledger: second.ledger })).state, c.spendable));
}

{
  // The next month is prepared more than 7 days after payday: RPC keeps only the new funding.
  const c = new Chain();
  c.fund(500n);
  c.sendIn(3n);
  const saved = await c.read();
  const end = c.pay(saved.state, 400n);
  c.oldest = c.ledger + 1;
  c.fund(700n);
  check("after RPC dropped the payday, the kept states open the next month", same((await c.read(saved, [end])).state, c.spendable) && c.spendable.v === 803n);
  const lost = await c.read({ state: saved.state, ledger: saved.ledger }).then(() => "read", (e) => (e instanceof BalanceUnknown ? "unknown" : String(e)));
  check("with neither it is unknown, never a wrong balance", lost === "unknown");
}
{
  // Extra money whose event is gone: what can be spent is known, what waits is not.
  const c = new Chain();
  c.sendIn(3n);
  c.oldest = 2;
  c.ledger = 5;
  const s = await c.read();
  check("received money that can't be opened stays unknown and blocks nothing until it is merged", s.state.v === 0n && s.receiving === undefined);
}
