// Balances after Stellar RPC drops old events (about 7 days): opened from the saved state, refused without one.
import { Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { H, deriveKeys, randomScalar, scalarMul } from "stellar-confidential-token-sdk";
import { check } from "./harness.ts";
import { commit, pointBytes, type Point } from "../src/curve.ts";
import { sc, type Rpc } from "../src/chain.ts";
import { BalanceUnknown, readAccountState, readVaultState } from "../src/history.ts";

const TOKEN = "CAFTMQXR6NSSK4J5Y744M5JURXCSLD7PQCNMC2F7OABUDYKLYOYU4PQW";
const VAULT = "CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS";
const W = Keypair.random().publicKey();
const keys = deriveKeys(randomScalar(), 0x77n);
const zero = { v: 0n, r: 0n };

/** RPC with one deposit of 500 at ledger 10, keeping events from `oldest` on. */
function rpcWith(o: { oldest: number; spendable: Point; receiving: Point; to: string }): Rpc {
  const deposit = {
    txHash: "d1", ledger: 10, contractId: TOKEN,
    topic: [xdr.ScVal.scvSymbol("deposit"), sc.addr(o.to), sc.addr(o.to)],
    value: nativeToScVal({ amount: 500n }, { type: { amount: ["symbol", "i128"] } }),
  };
  return {
    view: async () => ({ spending_public_key: pointBytes(scalarMul(5n, H)), viewing_public_key: pointBytes(keys.PVK), spendable_commitment: pointBytes(o.spendable), receiving_commitment: pointBytes(o.receiving), auditor_id: 1 }),
    server: {
      getHealth: async () => ({ oldestLedger: o.oldest, latestLedger: 100 }),
      getEvents: async (q: { startLedger?: number }) => ({ events: deposit.ledger >= Math.max(q.startLedger ?? 0, o.oldest) ? [deposit] : [], latestLedger: 100, cursor: undefined }),
    },
  } as unknown as Rpc;
}
const unknown = (p: Promise<unknown>) => p.then(() => false, (e) => e instanceof BalanceUnknown);

const got = { v: 500n, r: 0n };
const fresh = await readAccountState(rpcWith({ oldest: 1, spendable: commit(0n, 0n), receiving: commit(500n, 0n), to: W }), TOKEN, W, keys);
check("a balance opens from the events RPC keeps", fresh.source === "events" && fresh.total === 500n);

const late = rpcWith({ oldest: 50, spendable: commit(0n, 0n), receiving: commit(500n, 0n), to: W });
const kept = await readAccountState(late, TOKEN, W, keys, { spendable: zero, receiving: got, ledger: 20 });
check("after RPC drops the events it opens from the saved state", kept.source === "saved" && kept.total === 500n);
check("with no saved state it is unknown, not zero", await unknown(readAccountState(late, TOKEN, W, keys)));
check("a saved state that does not open the chain's commitments is refused", await unknown(readAccountState(late, TOKEN, W, keys, { spendable: zero, receiving: { v: 501n, r: 0n }, ledger: 20 })));

const vault = rpcWith({ oldest: 50, spendable: commit(500n, 0n), receiving: commit(0n, 0n), to: VAULT });
check("a vault opens from its saved state", (await readVaultState(vault, TOKEN, VAULT, keys.vk, { state: got, ledger: 20 })).state.v === 500n);
check("a vault opens from the state expected after a prepared payday", (await readVaultState(vault, TOKEN, VAULT, keys.vk, null, [got])).state.v === 500n);
check("a vault with neither is unknown", await unknown(readVaultState(vault, TOKEN, VAULT, keys.vk)));
