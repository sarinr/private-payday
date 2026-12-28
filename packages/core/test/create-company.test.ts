// FactoryClient.createCompany against a fake RPC: when it retries and when it does not.
import { SorobanDataBuilder } from "@stellar/stellar-sdk";
import { H } from "stellar-confidential-token-sdk";
import { FactoryClient, Keypair, RETRY_IDS, TxFailed, keypairSigner, type Rpc } from "../src/index.ts";
import { check } from "./harness.ts";

const FOOTPRINT = JSON.stringify([{ data: "trying to access contract data key outside of the footprint", call: "register_key" }]);
const VAULT = "CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS";
/** What testnet reported when five joins raced: the signed auth named an id someone else took. */
const AUTH_MISMATCH = JSON.stringify([{ topics: [{ symbol: "error" }, { error: { auth: "invalid_action" } }], data: { vec: [{ string: "contract call failed" }, { symbol: "register" }] } }]);

/** A fake chain where `outcomes[i]` decides the i-th submission. */
function fakeRpc(outcomes: Array<"ok" | "conflict" | "auth-mismatch" | "contract-error" | "not-found" | "other-footprint">) {
  let counter = 7;
  let created = false;
  const sends: string[] = [];
  const footprints: number[] = [];
  const rpc = {
    async view(_c: string, fn: string) {
      if (fn === "vault_address") return VAULT;
      if (fn === "next_auditor_id") return counter;
      if (fn === "is_company") return created;
      if (fn === "config") return { auditors: "CBTHIRCMGF7HP6L2UWNCDW32BMI6ZSC46LBFVFSQ6EDN4CB2UMFLRVPS" };
      throw new Error(fn);
    },
    async send(_s: unknown, _op: unknown, _l: string, adjust?: (d: SorobanDataBuilder) => SorobanDataBuilder) {
      const base = new SorobanDataBuilder().setResources(1000, 0, 100).setResourceFee(1000);
      footprints.push((adjust ? adjust(base) : base).getReadWrite().length);
      const o = outcomes[sends.length] ?? "ok";
      sends.push(o);
      if (o === "ok") {
        counter++;
        created = true;
        return { hash: `h${sends.length}`, ledger: 1, feeCharged: "1", envelopeBytes: 1 };
      }
      if (o === "conflict" || o === "auth-mismatch" || o === "other-footprint") counter++; // someone else took the id
      if (o === "not-found") throw new TxFailed("create_company: NOT_FOUND", `h${sends.length}`, undefined, "NOT_FOUND");
      if (o === "contract-error") throw new TxFailed("create_company: FAILED", `h${sends.length}`, 3, "FAILED");
      throw new TxFailed("create_company: FAILED", `h${sends.length}`, undefined, "FAILED");
    },
    async diagnostics(hash: string) {
      const o = outcomes[Number(hash.slice(1)) - 1];
      return o === "conflict" ? FOOTPRINT : o === "auth-mismatch" ? AUTH_MISMATCH : o === "other-footprint" ? JSON.stringify([{ data: "outside of the footprint", call: "deploy" }]) : "[{}]";
    },
  };
  return { rpc: rpc as unknown as Rpc, sends, footprints };
}

async function run(outcomes: Parameters<typeof fakeRpc>[0]) {
  const { rpc, sends, footprints } = fakeRpc(outcomes);
  const f = new FactoryClient(rpc, "CAD5KLANZ33BRT3W4IE2RJ7YR7MRHCF4TMCUH3HCUMPQTM5JCKBJNBDQ");
  const retries: number[] = [];
  const args = { employer: Keypair.random().publicKey(), salt: new Uint8Array(32), name: "Co", auditorPoint: H, registerData: new Uint8Array() };
  try {
    const r = await f.createCompany(keypairSigner(Keypair.random()), args, { delayMs: () => 0, onRetry: (n) => retries.push(n) });
    return { ok: true as const, attempts: r.attempts, sends, retries, footprints };
  } catch (e) {
    return { ok: false as const, error: e as TxFailed, sends, retries, footprints };
  }
}

{
  const r = await run(["conflict", "ok"]);
  check("counter conflict, then success: retried once", r.ok && r.attempts === 2 && r.sends.length === 2 && r.retries.join() === "2");
  check("first attempt keeps the simulated footprint; the retry covers the next ids", r.footprints.join() === `0,${RETRY_IDS}`);
}
{
  const r = await run(["conflict", "conflict", "ok"]);
  check("two conflicts, then success on the third attempt", r.ok && r.attempts === 3);
}
{
  const r = await run(["auth-mismatch", "auth-mismatch", "ok"]);
  check("an auth mismatch on register (another join took the id) is retried", r.ok && r.attempts === 3);
}
{
  const r = await run(["conflict", "auth-mismatch", "conflict", "auth-mismatch", "conflict", "auth-mismatch", "conflict", "ok"]);
  check("seven conflicts, then success on the eighth attempt", r.ok && r.attempts === 8);
}
{
  const r = await run(Array.from({ length: 9 }, () => "conflict" as const));
  check("eight conflicts: stops after 8 attempts with a clear error", !r.ok && r.sends.length === 8 && /8 times in a row; nothing was created/.test(r.error.message));
}
{
  const r = await run(["contract-error", "ok"]);
  check("a contract error is not retried", !r.ok && r.sends.length === 1 && r.error.contractError === 3);
}
{
  const r = await run(["not-found", "ok"]);
  check("an outcome that is not final is not retried", !r.ok && r.sends.length === 1 && r.error.status === "NOT_FOUND");
}
{
  const r = await run(["other-footprint", "ok"]);
  check("a footprint error outside register_key is not retried", !r.ok && r.sends.length === 1);
}

// join: the same counter, the same retry; a worker already registered is not retried.
{
  let counter = 3;
  let joined = false;
  const outcomes = ["conflict", "ok"];
  const sends: string[] = [];
  const rpc = {
    async view(_c: string, fn: string) {
      if (fn === "next_auditor_id") return counter;
      if (fn === "auditor_of") return joined ? counter - 1 : null;
      if (fn === "config") return { auditors: "CBTHIRCMGF7HP6L2UWNCDW32BMI6ZSC46LBFVFSQ6EDN4CB2UMFLRVPS" };
      throw new Error(fn);
    },
    async send() {
      const o = outcomes[sends.length] ?? "ok";
      sends.push(o);
      counter++;
      if (o === "ok") {
        joined = true;
        return { hash: `h${sends.length}`, ledger: 1, feeCharged: "1", envelopeBytes: 1 };
      }
      throw new TxFailed("join: FAILED", `h${sends.length}`, undefined, "FAILED");
    },
    async diagnostics() {
      return FOOTPRINT;
    },
  };
  const f = new FactoryClient(rpc as unknown as Rpc, "CAD5KLANZ33BRT3W4IE2RJ7YR7MRHCF4TMCUH3HCUMPQTM5JCKBJNBDQ");
  const r = await f.join(keypairSigner(Keypair.random()), { worker: Keypair.random().publicKey(), vault: VAULT, inviteId: new Uint8Array(32), auditorPoint: H, registerData: new Uint8Array() }, { delayMs: () => 0 });
  check("join retries a counter conflict and lands on the second attempt", r.attempts === 2 && sends.join() === "conflict,ok");
}
