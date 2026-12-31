// Funding routes: one table, the same checks for every row.
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { isOurBurn, isRejection } from "../src/evm.ts";
import { CCTP, EVM_CHAINS, FUNDING_CHAINS, StillOnItsWay, alreadyDelivered, assertBurnPlan, fetchFeeBps, waitForAttestation, contractBytes32, forwarderHookData, grossForNet, maxFeeFor, parseForwarderHook, planBurn, stroopsToUsdc6 } from "../src/index.ts";
import { check, throws } from "./harness.ts";

const vault = StrKey.encodeContract(Keypair.random().rawPublicKey());
const fwd = contractBytes32(CCTP.forwarder);

check("forwarder bytes32 is 32 bytes", fwd.length === 66);
const hook = forwarderHookData(vault);
check("hook: 24 zero bytes, version 0, length 56, then the strkey", hook.length === 88 && hook.slice(0, 28).every((b) => b === 0) && hook[31] === 56 && new TextDecoder().decode(hook.slice(32)) === vault);
check("hook round-trips", parseForwarderHook(hook) === vault);
check("hook refuses a G… account and a typo", throws(() => forwarderHookData(Keypair.random().publicKey())) && throws(() => forwarderHookData(vault.slice(0, -1) + (vault.endsWith("A") ? "B" : "A"))));
check("hook parse refuses a bad layout", parseForwarderHook(new Uint8Array(10)) === null && parseForwarderHook(Uint8Array.from([1, ...hook.slice(1)])) === null);

// Amounts: measured on Base Sepolia, 2,500,000 net at 1.3 bps -> 2,500,326 sent, fee 325.
const g = grossForNet(2_500_000n, 1.3);
check("gross-up matches the measured Base Sepolia transfer (2,500,326, fee 326 max)", g.amount === 2_500_326n && g.amount - g.fee >= 2_500_000n);
check("standard: no fee, exact", grossForNet(1_000_000n, 0).amount === 1_000_000n && grossForNet(1_000_000n, 0).fee === 0n);
for (const [net, bps] of [[1n, 1.3], [999_999n, 1.3], [10_150_000_000n, 1.3], [7n, 14], [123_456_789n, 0.5]] as const) {
  const r = grossForNet(net, bps);
  const fee = (r.amount * BigInt(Math.round(bps * 100)) + 999_999n) / 1_000_000n;
  check(`gross-up ${net} at ${bps} bps: at least the total arrives, at most 1 unit over`, r.amount - fee >= net && r.amount - fee - net <= 1n);
}
check("7-decimal totals round up to whole 6-decimal units", stroopsToUsdc6(101_500_000_000n) === 10_150_000_000n && stroopsToUsdc6(11n) === 2n && stroopsToUsdc6(10n) === 1n);
check("maxFee: twice the quote, at least 1, 0 for standard", maxFeeFor(325n, true) === 650n && maxFeeFor(0n, true) === 1n && maxFeeFor(325n, false) === 0n);

check("hook parse refuses extra bytes", parseForwarderHook(Uint8Array.from([...hook, 0])) === null);
check("maxFee stays below the amount", maxFeeFor(60n, true, 100n) === 99n && maxFeeFor(0n, true, 1n) === 0n);
check("a fee rate below 0, of 10,000 or more, or not a number is refused", [-1, 10_000, NaN, Infinity].every((b) => throws(() => grossForNet(1_000_000n, b))) && grossForNet(1n, 9_999).amount > 0n);

{
  const realFetch = globalThis.fetch;
  const answer = (body: unknown, status = 200) => (globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as typeof fetch);
  const how = (p: Promise<unknown>) => p.then((v) => v, (e) => (e instanceof StillOnItsWay ? "on its way" : "error"));
  const quick = { maxSecs: 0.02, everyMs: 5 };
  const chain = EVM_CHAINS[4]!;
  for (const minimumFee of [-1, 10_000, "1.3", null]) {
    answer([{ finalityThreshold: 1000, minimumFee }]);
    check(`a quoted fee of ${JSON.stringify(minimumFee)} is refused`, (await how(fetchFeeBps(6, true))) === "error");
  }
  answer([{ finalityThreshold: 1000, minimumFee: 1.3 }]);
  check("a quoted fee of 1.3 is taken", (await fetchFeeBps(6, true)) === 1.3);
  answer({ messages: [{ status: "pending_confirmations", attestation: "PENDING" }] });
  check("the wait for Circle ends: the money is on its way", (await how(waitForAttestation(chain, "0x1", true, quick))) === "on its way");
  answer({}, 500);
  check("so does it while Circle's API fails", (await how(waitForAttestation(chain, "0x1", true, quick))) === "on its way");
  answer({ messages: [{ status: "complete", message: "0x12", attestation: "0xabcd" }] });
  check("a signed message is used", ((await waitForAttestation(chain, "0x1", true, quick)).message) === "0x12");
  for (const bad of [{ message: "0x1", attestation: "0xab" }, { message: "0x12", attestation: "ab" }, { message: "<html>", attestation: "0xab" }]) {
    answer({ messages: [{ status: "complete", ...bad }] });
    check(`message ${bad.message}, attestation ${bad.attestation}: refused at once`, (await how(waitForAttestation(chain, "0x1", true, quick))) === "error");
  }
  globalThis.fetch = realFetch;
}
check("only error 6908 means delivered already", alreadyDelivered(new Error("mint_and_forward: simulation failed: Error(Contract, #6908)")) && !alreadyDelivered(new Error("invalid nonce")) && !alreadyDelivered(new Error("Error(Contract, #69081)")));

{
  // The burn of the official January 2027 run, from Base Sepolia's logs.
  const B = { usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", account: "0x2f9d52B2D5A0c8A29794F7320140046eFA266672", vault: "CD76L4SNM33UPUO7WRZ2GATW2S4LJGZ4QX6ZN5DOPDROWEVJ32XPA44F", amount: 8_751_138n };
  const log = {
    address: "0x8fe6b999dc680ccfdd5bf7eb0974218be2542daa",
    topics: ["0x0c8c1cbdc5190613ebd485511d4e2812cfa45eecb79d845893331fedad5130a5", "0x000000000000000000000000036cbd53842c5426634e7929541ec2318f3dcf7e", "0x0000000000000000000000002f9d52b2d5a0c8a29794f7320140046efa266672", "0x00000000000000000000000000000000000000000000000000000000000003e8"],
    data: "0x00000000000000000000000000000000000000000000000000000000008588223de86ac50b47eaf2840fe23e48179551660fd1072fba6f445d4a6bd7af4ab93e000000000000000000000000000000000000000000000000000000000000001bda6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b83de86ac50b47eaf2840fe23e48179551660fd1072fba6f445d4a6bd7af4ab93e00000000000000000000000000000000000000000000000000000000000008e400000000000000000000000000000000000000000000000000000000000000e000000000000000000000000000000000000000000000000000000000000000580000000000000000000000000000000000000000000000000000000000000038434437364c34534e4d33335550554f3757525a32474154573253344c4a475a345158365a4e35444f5044524f5745564a33325850413434460000000000000000",
  };
  check("our burn is recognised, also without a known amount", isOurBurn(log, B) && isOurBurn(log, { ...B, amount: undefined }));
  check("another amount, vault, account or token is not ours", ![{ amount: 1n }, { vault }, { account: B.usdc }, { usdc: B.account }].some((x) => isOurBurn(log, { ...B, ...x })));
  check("another recipient, chain, contract or event is not ours", ![{ data: log.data.replace("3de86ac5", "3de86ac6") }, { data: log.data.replace("1bda6f", "1ada6f") }, { address: B.usdc }, { topics: ["0x" + "11".repeat(32), ...log.topics.slice(1)] }].some((x) => isOurBurn({ ...log, ...x }, B)));
}
check("only a clear no is a rejection", isRejection({ code: 4001 }) && !isRejection(new Error("rejected by the network")) && !isRejection(new Error("timeout")) && !isRejection({ code: -32603 }));

const domains = new Set<number>();
for (const c of EVM_CHAINS) {
  domains.add(c.domain);
  check(`${c.name}: USDC address is 20 bytes`, /^0x[0-9a-fA-F]{40}$/.test(c.usdc));
  const fast = c.fast;
  const p = planBurn(c, vault, 10_150_0000000n, 1.3, fast);
  check(`${c.name}: mintRecipient and destinationCaller are the forwarder, hook names the vault`, p.mintRecipient === fwd && p.destinationCaller === fwd && parseForwarderHook(p.hookData) === vault);
  check(`${c.name}: amount covers the total (${fast ? "fast" : "standard"})`, p.amount - p.fee >= 10_150_000_000n && (fast || p.fee === 0n));
  check(`${c.name}: a plan for another vault fails the last check`, throws(() => assertBurnPlan(p, StrKey.encodeContract(Keypair.random().rawPublicKey()))));
  if (!c.fast) check(`${c.name}: fast refused where unsupported`, throws(() => planBurn(c, vault, 1n, 1.3, true)));
  if (c.fastOnly) check(`${c.name}: standard refused (fast only)`, throws(() => planBurn(c, vault, 1n, 1.3, false)));
}
check("distinct domains, no Stellar; 23 routes offered (EDGE and Injective left out)", domains.size === EVM_CHAINS.length && !domains.has(27) && FUNDING_CHAINS.length === 23 && !FUNDING_CHAINS.some((c) => c.domain === 28 || c.domain === 29));
check("a tampered recipient fails the last check", (() => {
  const p = planBurn(EVM_CHAINS[4]!, vault, 1n, 1.3, true);
  return throws(() => assertBurnPlan({ ...p, mintRecipient: `0x${"11".repeat(32)}` }, vault)) && throws(() => assertBurnPlan({ ...p, destinationCaller: `0x${"00".repeat(32)}` }, vault));
})());
