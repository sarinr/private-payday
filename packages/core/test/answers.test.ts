// A read error is never an answer: not "no account", and not "the transaction was not sent".
import { deriveKeys, randomScalar } from "stellar-confidential-token-sdk";
import { check } from "./harness.ts";
import { Rpc, TxFailed } from "../src/chain.ts";
import { accountOrNull } from "../src/payment.ts";
import { SendRefused, checkSend } from "../src/send.ts";
import { fetchSettlementEvents } from "../src/verify.ts";

const [T, A, B] = ["CAFTMQXR6NSSK4J5Y744M5JURXCSLD7PQCNMC2F7OABUDYKLYOYU4PQW", "GDMCWGVKITOZMILNRUL6UXQQK3H2ITCLXIG2GFLOUZPZTTQZ3U75Q77V", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"];
const keys = deriveKeys(randomScalar(), 0x77n);
const failing = (e: unknown) => ({ view: async () => { throw e; } }) as unknown as Rpc;
const how = (p: Promise<unknown>) => p.then((v) => v, (e) => (e instanceof SendRefused ? "refused" : "error"));

check("an account the token does not know is null", (await how(accountOrNull(failing(new TxFailed("Error(Contract, #3501)", undefined, 3501)), T, A))) === null);
check("a failed read of an account is an error", (await how(accountOrNull(failing(new Error("HTTP 500")), T, A))) === "error");
const send = { token: T, account: A, to: B, amount: 1n, keys };
check("a send to an unregistered address is refused", (await how(checkSend(failing(new TxFailed("Error(Contract, #3501)", undefined, 3501)), send))) === "refused");
check("a failed read does not say that the address can't receive", (await how(checkSend(failing(new Error("HTTP 500")), send))) === "error");

const now = Math.floor(Date.now() / 1000);
function rpc(answers: (Record<string, unknown> | Error)[]) {
  const r = new Rpc("http://127.0.0.1:9");
  r.settling = { everyMs: 1, graceSecs: 0 };
  let i = 0;
  Object.assign(r.server, { getTransaction: async () => { const a = answers[Math.min(i++, answers.length - 1)]!; if (a instanceof Error) throw a; return a; } });
  return r;
}
const missing = (oldest: number, latest: number) => ({ status: "NOT_FOUND", oldestLedgerCloseTime: String(oldest), latestLedgerCloseTime: String(latest) });
check("a transaction found after a failed read went through", (await how(rpc([new Error("HTTP 500"), { status: "SUCCESS" }]).outcome("h", now + 60))) === "SUCCESS");
check("it was not sent only when a ledger closed after its deadline", (await how(rpc([missing(1, now - 1), missing(1, now + 61)]).outcome("h", now + 60))) === "NOT_SENT");
check("rpc that never answers says nothing about it", (await how(rpc([new Error("HTTP 500")]).outcome("h", now - 5))) === "error");
check("rpc that is behind the deadline says nothing about it", (await how(rpc([missing(1, now - 100)]).outcome("h", now - 5))) === "error");
check("a transaction older than rpc keeps is too old to tell", (await how(rpc([missing(now - 50, now)]).outcome("h", now - 100))) === "TOO_OLD");

{
  // A run paid before the ledgers RPC keeps: RPC refuses such a range, and the saved copy must be used.
  let asked = 0;
  const old = { server: { getHealth: async () => ({ oldestLedger: 1000, latestLedger: 2000 }), getEvents: async (q: { startLedger: number; endLedger?: number }) => {
    asked++;
    if (q.endLedger !== undefined && q.endLedger <= q.startLedger) throw new Error("startLedger must be within the ledger range: 1000 - 2000");
    return { events: [], latestLedger: 2000 };
  } } } as unknown as Rpc;
  check("events older than rpc keeps are gone, not a read error", ((await how(fetchSettlementEvents(old, T, T, 1000, 400))) as unknown[]).length === 0 && asked === 0);
  check("a range rpc keeps is still asked for", ((await how(fetchSettlementEvents(old, T, T, 900, 1500))) as unknown[]).length === 0 && asked === 1);
}
