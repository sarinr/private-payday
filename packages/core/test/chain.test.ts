// Network answers: a transaction result is never a network failure, tx_bad_seq builds again,
// TRY_AGAIN_LATER sends the same signed transaction again, and HTTP 429/502/503/504 are retried only as real status codes.
import { Account, Contract, Keypair, SorobanDataBuilder, xdr } from "@stellar/stellar-sdk";
import { check } from "./harness.ts";
import { Rpc, TxFailed, isTransient, keypairSigner, networkBusy, resultCodeOf } from "../src/chain.ts";

const result = (code: "txBadSeq" | "txBadAuth" | "txTooLate" | "txInsufficientFee", fee = 515027n) =>
  new xdr.TransactionResult({ feeCharged: fee, result: xdr.TransactionResultResult[code](), ext: xdr.TransactionResultExt.v0() });

check("result codes are read as values", resultCodeOf(result("txBadAuth")) === "tx_bad_auth" && resultCodeOf(result("txTooLate")) === "tx_too_late");

for (const n of ["502", "503", "504", "429"]) {
  const fee = BigInt(`51${n}27`);
  const e = new TxFailed(`send: rejected before inclusion: ${JSON.stringify({ fee_charged: String(fee), result: "tx_bad_auth" })}`, undefined, undefined, undefined, "tx_bad_auth");
  check(`a rejected transaction whose fee contains ${n} is not a network failure`, !isTransient(e));
  check(`a fee of ${fee} in plain text is not a network failure`, !isTransient(new Error(`fee_charged ${fee}`)));
  check(`HTTP ${n} is retried`, isTransient(new Error(`Request failed with status code ${n}`)) && isTransient(Object.assign(new Error("x"), { response: { status: Number(n) } })));
}

/** An Rpc whose server answers sendTransaction from `answers`, one per attempt. */
function fakeRpc(answers: ("SUCCESS" | "TRY_AGAIN_LATER" | "txBadSeq" | "txBadAuth" | "txTooLate")[]) {
  const r = new Rpc("http://localhost:1");
  r.passphrase = "Test SDF Network ; September 2015";
  r.tryAgain = { attempts: 3, delayMs: 1 };
  let seq = 1n;
  const built: string[] = [];
  const s = r.server as unknown as Record<string, unknown>;
  s.getAccount = async (a: string) => new Account(a, String(seq++));
  s.simulateTransaction = async () => ({ id: "1", latestLedger: 1, minResourceFee: "100", transactionData: new SorobanDataBuilder(), result: { auth: [], retval: xdr.ScVal.scvVoid() }, events: [], _parsed: true });
  s.sendTransaction = async (tx: { hash(): Buffer }) => {
    built.push(Buffer.from(tx.hash()).toString("hex"));
    const a = answers.shift()!;
    return a === "SUCCESS" ? { status: "PENDING", hash: built.at(-1) } : a === "TRY_AGAIN_LATER" ? { status: a, hash: built.at(-1) } : { status: "ERROR", hash: built.at(-1), errorResult: result(a) };
  };
  s.pollTransaction = async () => ({ status: "SUCCESS", ledger: 5, returnValue: xdr.ScVal.scvVoid(), resultXdr: { feeCharged: 100n } });
  return { r, built };
}
const op = new Contract("CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS").call("f");
const signer = keypairSigner(Keypair.random());

{
  const { r, built } = fakeRpc(["txBadSeq", "SUCCESS"]);
  const sent = await r.send(signer, op, "f").catch((e) => e);
  check("tx_bad_seq builds the transaction again with the next sequence number", !(sent instanceof Error) && built.length === 2 && built[0] !== built[1], String(sent));
}
for (const code of ["txBadAuth", "txTooLate"] as const) {
  const { r, built } = fakeRpc([code, "SUCCESS"]);
  const e = await r.send(signer, op, "f").catch((x) => x);
  const want = code === "txBadAuth" ? "tx_bad_auth" : "tx_too_late";
  check(`${want} is sent once and fails with its code`, e instanceof TxFailed && e.resultCode === want && built.length === 1 && !isTransient(e), String(e?.message));
}
{
  const { r, built } = fakeRpc(["TRY_AGAIN_LATER", "TRY_AGAIN_LATER", "SUCCESS"]);
  const sent = await r.send(signer, op, "f").catch((e) => e);
  check("TRY_AGAIN_LATER sends the same signed transaction again until the network takes it", !(sent instanceof Error) && built.length === 3 && new Set(built).size === 1, String(sent));
  check("…and it is remembered, so a payday can allow more time", Date.now() - networkBusy.at < 60_000);
}
{
  const { r, built } = fakeRpc(["TRY_AGAIN_LATER", "TRY_AGAIN_LATER", "TRY_AGAIN_LATER", "TRY_AGAIN_LATER", "SUCCESS"]);
  const e = await r.send(signer, op, "f").catch((x) => x);
  const u = (e as { unsettledTx?: { hash: string } })?.unsettledTx;
  check("a network that stays busy fails after the last attempt, with the hash to check before sending again", e instanceof Error && !(e instanceof TxFailed) && built.length === 4 && u?.hash === built[0], String(e?.message));
}

{
  // The first transaction lands in ledger 5. The next simulation is answered from ledger 4 twice, then from 5.
  const { r, built } = fakeRpc(["SUCCESS", "SUCCESS"]);
  r.catchUp = { attempts: 4, delayMs: 1 };
  await r.send(signer, op, "mint");
  const good = await (r.server as unknown as { simulateTransaction(): Promise<object> }).simulateTransaction();
  const from = [4, 4, 5];
  (r.server as unknown as Record<string, unknown>).simulateTransaction = async () => {
    const latestLedger = from.shift()!;
    return latestLedger < 5 ? { id: "1", latestLedger, error: "HostError: Error(Contract, #100)", events: [], _parsed: true } : { ...good, latestLedger };
  };
  const sent = await r.send(signer, op, "fund_run").catch((e) => e);
  check("an answer from a ledger before our last transaction is asked for again, not taken as a refusal", !(sent instanceof Error) && built.length === 2 && from.length === 0, String(sent));
  (r.server as unknown as Record<string, unknown>).simulateTransaction = async () => ({ id: "1", latestLedger: 5, error: "HostError: Error(Contract, #100)", events: [], _parsed: true });
  const e = await r.send(signer, op, "fund_run").catch((x) => x);
  check("a refusal from a current ledger is final", e instanceof TxFailed && e.contractError === 100, String(e));
}
