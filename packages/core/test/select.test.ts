// Choosing the deployment by factory: known, unknown, and a factory that cannot be read.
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
Object.assign(readPolicy, saved);
