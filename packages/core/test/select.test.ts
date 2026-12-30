// Choosing the deployment by factory: known, unknown, and a factory that cannot be read; an unknown factory fails check 1 even when later reads fail.
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { readPolicy, selectDeployment, verifyAnyRun, type Deployment, type Rpc } from "../src/index.ts";
import { check } from "./harness.ts";

const cid = () => StrKey.encodeContract(Keypair.random().rawPublicKey());
const mk = (profile: string): Deployment => ({
  profile, network: { name: "testnet", rpc: "", passphrase: "", protocol: 30 }, reclaim_delay_secs: 300,
  contracts: { underlying: cid(), underlying_kind: "", verifier: cid(), auditors: cid(), token: cid(), factory: cid() },
  wasm_hashes: {}, verification_keys_sha256: {}, auditor0_public_key: "",
});
const demo = mk("testnet-demo");
const circle = mk("testnet-circle");
const VAULT = cid();

/** An Rpc whose is_company answers come from `answers` by factory; "down" throws a network error. */
function fakeRpc(answers: Record<string, boolean | "down">): Rpc {
  return {
    view: async (id: string, fn: string) => {
      if (fn !== "is_company") throw new Error(`unexpected view ${fn}`);
      const a = answers[id];
      if (a === "down") throw new Error("fetch failed");
      return a ?? false;
    },
  } as unknown as Rpc;
}

const saved = { ...readPolicy };
readPolicy.delayMs = () => 0;

{
  const c = await selectDeployment(fakeRpc({ [demo.contracts.factory]: false, [circle.contracts.factory]: true }), [demo, circle], VAULT);
  check("the factory that created the vault picks its deployment", c.kind === "known" && c.dep.profile === "testnet-circle");
}
{
  const c = await selectDeployment(fakeRpc({}), [demo, circle], VAULT);
  check("no known factory created it → unknown, never accepted", c.kind === "unknown");
}
{
  const c = await selectDeployment(fakeRpc({ [demo.contracts.factory]: false, [circle.contracts.factory]: "down" }), [demo, circle], VAULT);
  check("a factory that cannot be read → could not check, not unknown", c.kind === "could_not_check" && c.what.includes(circle.contracts.factory));
  const r = await verifyAnyRun(fakeRpc({ [demo.contracts.factory]: false, [circle.contracts.factory]: "down" }), [demo, circle], VAULT, 202612);
  check("…and verification says COULD_NOT_CHECK, never FAILED", r.result === "COULD_NOT_CHECK" && r.checks.length === 0);
}
{
  const c = await selectDeployment(fakeRpc({ [demo.contracts.factory]: true, [circle.contracts.factory]: "down" }), [demo, circle], VAULT);
  check("a yes from one factory wins even if another cannot be read", c.kind === "known" && c.dep.profile === "testnet-demo");
}
{
  // No known factory created the vault, and every later read fails (as when RPC no longer keeps its events).
  const down = () => async () => { throw new Error("fetch failed"); };
  const r0 = new Proxy({}, { get: (_t, k) => (k === "view" ? async (_id: string, fn: string) => { if (fn === "is_company") return false; throw new Error("fetch failed"); } : k === "then" ? undefined : down()) }) as unknown as Rpc;
  const r = await verifyAnyRun(r0, [demo, circle], VAULT, 202612);
  check("no known factory created it, later reads fail → FAILED on check 1, the rest not checked", r.result === "FAILED" && r.checks[0]?.status === "failed" && r.checks.slice(1).every((c) => c.status === "not_checked") && r.checks.length === 7, `${r.result} ${JSON.stringify(r.checks.map((c) => c.status))}`);
}
Object.assign(readPolicy, saved);
