// A transfer from another chain, with a fake EVM chain, EVM wallet, Circle and Stellar.
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { StillOnItsWay, contractBytes32, CCTP, forwarderHookData, type Rpc } from "@payday/core";
import { encodeAbiParameters, pad, toHex } from "@payday/core/evm";
import { t } from "./harness.ts";
import { NEW_CIRCLE } from "../src/config.ts";
import { resume } from "../src/components/Funding.tsx";
import { getBook, newPageLoad, setBook, updateBook, type Book } from "../src/lib/book.ts";
import { FeeWentUp, burnFromEvm, chainByDomain, confirmBurn, deliver, findBurn, quote, quoteAsShown } from "../src/lib/crosschain.ts";
import type { Who } from "../src/lib/engine.ts";
import { explain } from "../src/lib/errors.ts";
import { connectWallet } from "../src/lib/wallet.ts";

const VAULT = "CD76L4SNM33UPUO7WRZ2GATW2S4LJGZ4QX6ZN5DOPDROWEVJ32XPA44F";
const OTHER = "CC7WD4O3HI44SQBERPQTQB5THPBLACNAAQLI2JBYK3FMMLU7D5ZBXYZE";
const base = chainByDomain(6)!;
const ME = "0x2f9d52b2d5a0c8a29794f7320140046efa266672";
const APPROVE = `0x${"aa".repeat(32)}`;
const BURN = `0x${"bb".repeat(32)}`;
const NET = 1_0000000n;
const me = (await connectWallet()).address;
const fee = { address: Keypair.random().publicKey(), label: "fee", signer: { publicKey: "fee" } } as unknown as Who;
const quiet = () => undefined;

let bps = 1.3;
let nonce = 5;
let allowance = 0n;
let reverted = new Set<string>();
let logs: object[] = [];
let circle: object = { messages: [] };
let asked: string[] = [];
let walletSays: (to: string) => unknown = () => undefined;
/** A transaction that the wallet sent in place of the burn, with the same nonce. */
let replacement: { hash: string; logs: object[]; to: string; input: string } | null = null;

const burnLog = (hash: string, vault: string, amount: bigint) => ({
  address: CCTP.tokenMessenger, transactionHash: hash, blockNumber: "0x64", blockHash: pad("0x1"), logIndex: "0x0", transactionIndex: "0x0", removed: false,
  topics: ["0x0c8c1cbdc5190613ebd485511d4e2812cfa45eecb79d845893331fedad5130a5", pad(base.usdc), pad(ME), pad("0x3e8")],
  data: encodeAbiParameters(
    [{ type: "uint256" }, { type: "bytes32" }, { type: "uint32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "bytes" }],
    [amount, contractBytes32(CCTP.forwarder), CCTP.stellarDomain, pad("0x2"), contractBytes32(CCTP.forwarder), 2n, toHex(forwarderHookData(vault))],
  ),
});
const receipt = (hash: string) => ({ transactionHash: hash, status: reverted.has(hash) ? "0x0" : "0x1", blockNumber: "0x64", blockHash: pad("0x1"), transactionIndex: "0x0", from: ME, to: CCTP.tokenMessenger, logs: [], logsBloom: "0x", gasUsed: "0x1", cumulativeGasUsed: "0x1", effectiveGasPrice: "0x1", contractAddress: null, type: "0x2" });
const tx = (hash: string, t: { to: string; input: string }, blockNumber: string | null) => ({ hash, from: ME, nonce: "0x5", to: t.to, input: t.input, value: "0x0", gas: "0x1", gasPrice: "0x1", type: "0x0", blockNumber, blockHash: blockNumber && pad("0x1"), transactionIndex: blockNumber && "0x0", v: "0x1b", r: "0x1", s: "0x1" });
const evmRpc = (method: string, params: unknown[]): unknown => {
  if (method === "eth_blockNumber") return "0x64";
  if (method === "eth_chainId") return toHex(base.chainId);
  if (method === "eth_getTransactionCount") return toHex(nonce);
  if (method === "eth_getTransactionReceipt") {
    if (!replacement) return receipt(params[0] as string);
    return params[0] === replacement.hash ? { ...receipt(replacement.hash), logs: replacement.logs } : null;
  }
  if (method === "eth_getTransactionByHash") return tx(BURN, { to: CCTP.tokenMessenger, input: "0x12" }, null);
  if (method === "eth_getBlockByNumber") return { number: "0x64", hash: pad("0x1"), timestamp: "0x1", transactions: replacement ? [tx(replacement.hash, replacement, "0x64")] : [] };
  if (method === "eth_getLogs") return logs;
  // balanceOf, then allowance.
  if (method === "eth_call") return pad((params[0] as { data: string }).data.startsWith("0x70a08231") ? toHex(10n ** 12n) : toHex(allowance));
  throw new Error(method);
};
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const to = String(url instanceof Request ? url.url : url);
  const json = (x: unknown) => new Response(JSON.stringify(x), { headers: { "content-type": "application/json" } });
  if (to.includes("/fees/")) return json([{ finalityThreshold: 1000, minimumFee: bps }]);
  if (to.includes("/messages/")) return json(circle);
  const q = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
  return json({ jsonrpc: "2.0", id: q.id, result: evmRpc(q.method, q.params ?? []) });
}) as typeof fetch;
Object.assign(window, {
  ethereum: {
    request: async ({ method, params }: { method: string; params?: { to: string }[] }) => {
      if (method === "eth_requestAccounts") return [ME];
      if (method === "eth_sendTransaction") {
        const isBurn = params![0]!.to.toLowerCase() === CCTP.tokenMessenger.toLowerCase();
        asked.push(isBurn ? "burn" : "approve");
        const e = walletSays(isBurn ? "burn" : "approve");
        if (e) throw e;
        return isBurn ? BURN : APPROVE;
      }
      if (method.startsWith("wallet_")) return null;
      return evmRpc(method, params ?? []);
    },
  },
});

const start = (funding?: Book["funding"]) => {
  [bps, nonce, allowance, reverted, logs, circle, asked, walletSays] = [1.3, 5, 0n, new Set(), [], { messages: [] }, [], () => undefined];
  replacement = null;
  sessionStorage.clear();
  newPageLoad();
  setBook({ version: 2, mode: "wallet", task: "pay", factory: NEW_CIRCLE.contracts.factory, employer: { address: me }, workers: [], team: [], period: 202701, company: { name: "Co", vault: VAULT, auditorId: 1 }, funding });
};
const burn = async () => burnFromEvm(base, await quote(base, VAULT, NET, true), VAULT, NET, 202701, quiet);
const funding = () => getBook()!.funding!;

await t("a burn is kept with its month and amount, and checked on its chain", async () => {
  start();
  await burn();
  assert.deepEqual(asked, ["approve", "burn"]);
  assert.equal(funding().month, 202701);
  assert.equal(funding().burning!.amount, "1000131");
  assert.equal(funding().burnTx, BURN);
  await confirmBurn(base, VAULT, quiet);
  assert.equal(funding().burned, true);
});
await t("a reverted approval stops before the burn", async () => {
  start();
  reverted.add(APPROVE);
  await assert.rejects(burn(), /approval was reverted/);
  assert.deepEqual(asked, ["approve"]);
});
await t("a reverted burn is cleared, also one found after a reload, and a new one can be sent", async () => {
  start();
  await burn();
  reverted.add(BURN);
  const err = await resume({} as Rpc, 202701, fee, quiet).catch((e) => e);
  assert.match(explain(err).message, /reverted on Base Sepolia\. Nothing was sent\./);
  assert.deepEqual(funding(), { source: 6, fast: true, month: 202701 });
  reverted.clear();
  await burn();
  await confirmBurn(base, VAULT, quiet);
  assert.equal(funding().burned, true);
});
await t("a burn sped up in the wallet goes on with the new transaction", async () => {
  start();
  await burn();
  const faster = `0x${"cc".repeat(32)}`;
  nonce = 6;
  replacement = { hash: faster, logs: [burnLog(faster, VAULT, 1_000_131n)], to: CCTP.tokenMessenger, input: "0x12" };
  await confirmBurn(base, VAULT, quiet);
  assert.deepEqual([funding().burnTx, funding().burned], [faster, true]);
});
await t("a burn cancelled or replaced by something else in the wallet is forgotten", async () => {
  for (const other of [[], [burnLog("0x03", OTHER, 1_000_131n)], [burnLog("0x03", VAULT, 5n)]]) {
    start();
    await burn();
    nonce = 6;
    replacement = { hash: `0x${"dd".repeat(32)}`, logs: other, to: ME, input: "0x" };
    const e = await confirmBurn(base, VAULT, quiet).catch((x) => x);
    assert.match(explain(e).message, /cancelled on Base Sepolia\. Nothing was sent\./);
    assert.deepEqual(funding(), { source: 6, fast: true, month: 202701 });
  }
});
await t("a clear no in the wallet clears the burn; an unknown error does not", async () => {
  start();
  walletSays = (w) => (w === "burn" ? Object.assign(new Error("User rejected the request."), { code: 4001 }) : undefined);
  assert.equal(explain(await burn().catch((e) => e)).declined, true);
  assert.equal(funding().burning, undefined);
  walletSays = (w) => (w === "burn" ? Object.assign(new Error("connection lost, transaction rejected?"), { code: -32603 }) : undefined);
  await assert.rejects(burn());
  assert.equal(funding().burning!.nonce, 5);
});
await t("a fee above the one shown stops before the burn and carries the new quote", async () => {
  start();
  const shown = await quote(base, VAULT, 1_000_0000000n, true);
  bps = 14;
  const e = await quoteAsShown(shown, base, VAULT, 1_000_0000000n, true).catch((x) => x);
  assert.ok(e instanceof FeeWentUp && e.quote.fee > shown.fee);
  await assert.rejects(burnFromEvm(base, shown, VAULT, 1_000_0000000n, 202701, quiet), FeeWentUp);
  assert.ok(!asked.includes("burn"));
  bps = 1;
  assert.ok((await quoteAsShown(shown, base, VAULT, 1_000_0000000n, true)).fee < shown.fee);
});
await t("after a reload, only this account's burn to this vault is taken", async () => {
  start();
  const b = { account: ME, nonce: 5, fromBlock: 90, amount: "1000131" };
  assert.equal(await findBurn(base, b, VAULT), null);
  nonce = 7;
  logs = [burnLog("0x01", OTHER, 1_000_131n), burnLog("0x02", VAULT, 5n)];
  await assert.rejects(findBurn(base, b, VAULT), /no transfer is visible yet/);
  logs.push(burnLog(BURN, VAULT, 1_000_131n));
  assert.equal(await findBurn(base, b, VAULT), BURN);
  // Started with v0.3.0: no amount was kept.
  assert.equal(await findBurn(base, { account: ME, nonce: 5, fromBlock: 90 }, VAULT), "0x02");
});
await t("Circle takes too long: the burn stays, and the page offers to check again", async () => {
  start({ source: 6, fast: true, month: 202701, burnTx: BURN, burned: true });
  const e = await deliver({} as Rpc, fee, quiet, { maxSecs: 0.02, everyMs: 5 }).catch((x) => x);
  assert.ok(e instanceof StillOnItsWay);
  const p = explain(e);
  assert.match(p.message, /on its way/);
  assert.equal(p.retryText, "Check again");
  assert.equal(funding().burnTx, BURN);
});

const signed = { messages: [{ status: "complete", message: "0x12", attestation: "0x34" }] };
const stellar = (mint: () => unknown, calls: string[] = []) => ({
  view: async () => ({ status: 0 }),
  send: async (_s: unknown, op: { body: { invokeHostFunctionOp: { hostFunction: { invokeContract: { args: { u32?: number; value?: unknown }[] } } } } }, label: string) => {
    if (label === "mint_and_forward") mint();
    calls.push(label === "fund_from_balance" ? `${label} ${JSON.stringify(op.body.invokeHostFunctionOp.hostFunction.invokeContract.args[0])}` : label);
    return { hash: `h${calls.length}`, ledger: 1 };
  },
}) as unknown as Rpc;
await t("only Circle's error 6908 means that the money was delivered before", async () => {
  start({ source: 6, fast: true, month: 202701, burnTx: BURN, burned: true });
  circle = signed;
  const fails = (m: string) => stellar(() => { throw new Error(m); });
  assert.equal(await deliver(fails("mint_and_forward: simulation failed: Error(Contract, #6908)"), fee, quiet), "");
  await assert.rejects(deliver(fails("mint_and_forward: bad account nonce"), fee, quiet), /bad account nonce/);
});
await t("a transfer sent for December funds December, whatever month is on the page", async () => {
  start({ source: 6, fast: true, month: 202612, burnTx: BURN, burned: true });
  circle = signed;
  const calls: string[] = [];
  await resume(stellar(() => undefined, calls), 202701, fee, quiet);
  assert.equal(calls.length, 2);
  assert.match(calls[1]!, /202612/);
  assert.equal(getBook()!.funding, undefined);
});
await t("a transfer started with v0.3.0 has no month: it funds the one on the page", async () => {
  start({ source: 6, fast: true, burning: { account: ME, nonce: 5, fromBlock: 90 }, burnTx: BURN });
  circle = signed;
  const calls: string[] = [];
  await resume(stellar(() => undefined, calls), 202701, fee, quiet);
  assert.match(calls[1]!, /202701/);
  assert.equal(funding().burned, true);
});
globalThis.fetch = realFetch;
updateBook((b) => (b.funding = undefined));
