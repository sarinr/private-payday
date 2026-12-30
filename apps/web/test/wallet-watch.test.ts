// What a wallet's silent answers mean: locked or not approved, another account, another network, or nothing.
import assert from "node:assert/strict";
import { t } from "./harness.ts";
import { TESTNET, look, silentProbe, standing, type Probe } from "../src/lib/wallet-watch.ts";

const say = (addresses: string[], o: { answers?: boolean[]; network?: string } = {}): Probe => {
  let a = 0;
  let n = 0;
  return {
    answers: async () => o.answers?.[n++] ?? true,
    address: async () => addresses[Math.min(a++, addresses.length - 1)]!,
    network: async () => o.network ?? TESTNET,
  };
};
const after = async (p: Probe) => {
  const s = await look(p, 0);
  return s && standing("A", s);
};

await t("the same account is ok, another one is other", async () => {
  assert.equal(await after(say(["A"])), "ok");
  assert.equal(await after(say(["B"])), "other");
});
await t("two empty answers while the wallet answers: no access", async () => assert.equal(await after(say(["", ""])), "noaccess"));
await t("one empty answer is only a slow wallet", async () => assert.equal(await after(say(["", "A"])), "ok"));
await t("a wallet that stopped answering says nothing about the account", async () => {
  assert.equal(await after(say([""], { answers: [false] })), null);
  assert.equal(await after(say([""], { answers: [true, false] })), null);
  assert.equal(await after(say([""], { answers: [true, true, false] })), null);
});
await t("a question that is never answered does not stop the next one", async () => {
  const never = () => new Promise<never>(() => undefined);
  assert.equal(await look({ ...say(["A"]), answers: never }, 0, 5), null);
  // The address came, only the network did not: the account is still known.
  assert.deepEqual(await look({ ...say(["A"]), network: never }, 0, 5), { address: "A", network: undefined });
});
await t("a refused address read counts as empty", async () => assert.equal(await after({ ...say([""]), address: async () => { throw { code: -3 }; } }), "noaccess"));
await t("another network is said as such, also when the address is empty there", async () => {
  assert.equal(await after(say(["A"], { network: "Public" })), "network");
  assert.equal(await after(say([""], { network: "Public" })), "network");
});
await t("a network alone does not say the account is right", () => assert.equal(standing("A", { network: TESTNET }), null));

await t("modules are asked by what the Kit's interface gives, not by name", async () => {
  const base = { isAvailable: async () => true, getNetwork: async () => ({ networkPassphrase: TESTNET }) };
  const asked: unknown[] = [];
  const quiet = silentProbe({ ...base, getAddress: async (o?: object) => { asked.push(o); return { address: "A" }; } } as never);
  assert.equal(silentProbe({ ...base, getAddress: async () => ({ address: "A" }) }), null);
  assert.equal(silentProbe({ ...base, getAddress: async (_o?: object) => ({ address: "A" }), onChange: () => undefined }), null);
  assert.equal(await quiet!.address(), "A");
  assert.deepEqual(asked, [{ skipRequestAccess: true }]);
});
