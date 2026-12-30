// The auditor access file and what an auditor is told about a month.
import assert from "node:assert/strict";
import { Address, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { H, buildTransferWitness, deriveKeys, randomScalar, scalarMul } from "stellar-confidential-token-sdk";
import { auditMonth, commit, hex, paymentRecords, pointBytes, toBytes32, type Item, type PaymentRecord, type SavedEvent } from "@payday/core";
import { t } from "./harness.ts";
import { NEW, NEW_CIRCLE } from "../src/config.ts";
import { checkAccess, readAccessFile, writeAccessFile, type AccessFile } from "../src/lib/access-file.ts";
import { csvCell, toCsv } from "../src/lib/csv.ts";
import { fromJson, toJson } from "../src/lib/keep.ts";

const VAULT = "CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS";
const TOKEN = NEW.contracts.token;
const PASSWORD = "correct horse battery";
const b64 = (v: xdr.ScVal) => (v as unknown as { toXDR(f: string): string }).toXDR("base64");
const addr = (a: string) => b64(new Address(a).toScVal());
const sym = (s: string) => b64(xdr.ScVal.scvSymbol(s));
const u32 = (n: number) => b64(xdr.ScVal.scvU32(n));
const struct = (o: Record<string, unknown>, types: Record<string, string>) => b64(nativeToScVal(o, { type: Object.fromEntries(Object.entries(types).map(([k, v]) => [k, ["symbol", v]])) }));

// A vault pays two workers in one transaction.
const secret = randomScalar();
const vaultKeys = deriveKeys(randomScalar(), 0x77n);
const workers = [Keypair.random().publicKey(), Keypair.random().publicKey()];
const amounts = [1_500_0000000n, 2_250_0000000n];
const total = amounts[0]! + amounts[1]!;
let from = { v: total, r: 0n };
const events: SavedEvent[] = [];
const items: Item[] = [];
for (const [i, w] of workers.entries()) {
  const wit = buildTransferWitness({ keys: vaultKeys, ...from, amount: amounts[i]!, pvkB: deriveKeys(randomScalar(), 0x77n).PVK, kAudR: scalarMul(randomScalar(), H), kAudS: scalarMul(secret, H) });
  from = { v: wit.next.v, r: wit.next.r };
  const p = wit.payload;
  const f = (x: bigint) => Buffer.from(toBytes32(x));
  const cTransfer = Buffer.from(pointBytes(commit(amounts[i]!, BigInt(i + 7))));
  const at = { txHash: "aa".repeat(32), ledger: 9 };
  events.push({ ...at, contractId: VAULT, topics: [sym("item_settled"), u32(202612), u32(i + 1)], data: struct({ c_transfer: cTransfer, delta: f(1n), worker: w }, { c_transfer: "bytes", delta: "bytes", worker: "address" }) });
  const d = { b_tilde: f(p.bTilde), b_tilde_aud_s: f(p.bAudS), r_e_point: Buffer.from(pointBytes(p.rE)), r_tilde_aud_r: f(p.rAudR), r_tilde_aud_s: f(p.rAudS), sigma: f(p.sigma), v_tilde: f(p.vTilde), v_tilde_aud_r: f(p.vAudR), v_tilde_aud_s: f(p.vAudS) };
  events.push({ ...at, contractId: TOKEN, topics: [sym("transfer"), addr(VAULT), addr(w)], data: struct(d, Object.fromEntries(Object.keys(d).map((k) => [k, "bytes"]))) });
  items.push({ agreement_id: i + 1, worker: w, c_agreed: new Uint8Array(64), status: 1, c_transfer: cTransfer, settled_at: 1n });
}
const records = paymentRecords(events, VAULT, TOKEN);
const run = { period: 202612, total };
const month = (saved: PaymentRecord[], live: PaymentRecord[] = [], its = items, key = secret) => auditMonth({ vault: VAULT, token: TOKEN, auditorSecret: key, run, items: its, saved, live });

const content = { network: NEW.network.passphrase, factory: NEW.contracts.factory, vault: VAULT, token: TOKEN, company: "File Name", auditorId: 5, auditorKey: hex(toBytes32(secret)), records };
const chain = (o: { ours?: boolean; point?: bigint; down?: boolean } = {}) =>
  ({
    view: async (_id: string, fn: string) => {
      if (o.down) throw new Error("Request failed with status code 503");
      if (fn === "is_company") return o.ours ?? true;
      if (fn === "get_company") return { name: "Chain Name", token: TOKEN, auditor_id: 5 };
      return pointBytes(scalarMul(o.point ?? secret, H));
    },
  }) as never;
const text = await writeAccessFile(content, PASSWORD);
const file = await readAccessFile(text, PASSWORD);
const D = [NEW, NEW_CIRCLE];

await t("a correct file opens, with the company's name from the chain", async () => {
  const a = await checkAccess(chain(), file, D);
  assert.deepEqual([a.company, a.key === secret, a.records.length], ["Chain Name", true, 2]);
});
await t("a wrong password, a changed file and another file are refused", async () => {
  await assert.rejects(readAccessFile(text, "wrong password 12"), /password is wrong, or the file was changed/);
  const o = JSON.parse(text) as { sealed: string };
  const cut = o.sealed.length - 9;
  o.sealed = o.sealed.slice(0, cut) + (o.sealed[cut] === "A" ? "B" : "A") + o.sealed.slice(cut + 1);
  await assert.rejects(readAccessFile(JSON.stringify(o), PASSWORD), /password is wrong, or the file was changed/);
  await assert.rejects(readAccessFile("{}", PASSWORD), /not an auditor access file/);
  await assert.rejects(readAccessFile("nonsense", PASSWORD), /not an auditor access file/);
});
await t("a key that is not the company's registered one is refused", () => assert.rejects(checkAccess(chain({ point: secret + 1n }), file, D), /not this company's auditor key/));
await t("another network is refused", () => assert.rejects(checkAccess(chain(), { ...file, network: "Public" }, D), /another network/));
await t("a vault or factory that is not ours is refused", async () => {
  await assert.rejects(checkAccess(chain({ ours: false }), file, D), /not created by Private Payday/);
  await assert.rejects(checkAccess(chain(), { ...file, factory: VAULT }, D), /not created by Private Payday/);
});
await t("a read error is reported as one, not as a bad file", () => assert.rejects(checkAccess(chain({ down: true }), file, D), /503/));
await t("the file holds no spending key, salary, blinding value or name, also when the caller passes them", async () => {
  const more = { ...content, vaultRoot: "SPENDINGROOT", signature: "SIGNATURE", team: [{ name: "WORKERNAME", v: "1", rA: "BLINDVALUE" }] };
  const f = await readAccessFile(await writeAccessFile(more as Omit<AccessFile, "kind" | "version">, PASSWORD), PASSWORD);
  assert.deepEqual(Object.keys(f).sort(), ["auditorId", "auditorKey", "company", "factory", "kind", "network", "records", "token", "vault", "version"]);
  assert.ok(!/SPENDINGROOT|SIGNATURE|WORKERNAME|BLINDVALUE/.test(toJson(f)));
  assert.ok(!text.includes(content.auditorKey) && !text.includes(VAULT));
});
await t("a short password is not accepted", () => assert.rejects(writeAccessFile(content, "short"), /at least 12/));

await t("two payments of one transaction are read, one row each", () => {
  const m = month([], records);
  assert.deepEqual(m.rows.map((r) => [r.worker, r.amount, r.check]), workers.map((w, i) => [w, amounts[i], "chain"]));
  assert.deepEqual([m.sum, m.missing], [total, 0]);
});
await t("records older than RPC keeps are checked by the month's public total", () => assert.ok(month(records).rows.every((r) => r.check === "total")));
await t("missing payments are counted, and the rest is not called checked", () => {
  const m = month([records[0]!]);
  assert.deepEqual([m.missing, m.rows.length, m.sum], [1, 2, amounts[0]]);
  assert.deepEqual(m.rows.map((r) => r.check), ["unchecked", null]);
});
await t("a changed record is not shown as a payment", () => {
  const swap = (r: PaymentRecord, s: Partial<SavedEvent>, tr: Partial<SavedEvent> = {}): PaymentRecord => ({ settled: { ...r.settled, ...s }, transfer: { ...r.transfer, ...tr } });
  const [a, b] = records as [PaymentRecord, PaymentRecord];
  // The commitment of another payment, another worker's transfer, another contract, and garbage.
  assert.equal(month([swap(a, { data: b.settled.data }), b]).missing, 1);
  assert.equal(month([swap(a, {}, { topics: b.transfer.topics }), b]).missing, 1);
  assert.equal(month([swap(a, { contractId: TOKEN }), b]).missing, 1);
  assert.equal(month([swap(a, {}, { data: "AAAA" }), b]).missing, 1);
  // Another payment's ciphertext under this one: the sum no longer matches, so nothing counts as checked.
  assert.ok(month([swap(a, {}, { data: b.transfer.data }), b]).rows.every((r) => r.check === "unchecked"));
});
await t("a wrong key reads nothing", () => assert.equal(month(records, [], items, secret + 1n).missing, 2));
await t("a worker who is not paid yet is counted apart, and the total is not claimed", () => {
  const m = month(records, [], [items[0]!, items[1]!, { ...items[0]!, agreement_id: 3, status: 0, c_transfer: null }]);
  assert.deepEqual([m.unpaid, m.missing, m.rows[0]!.check], [1, 0, "unchecked"]);
});
await t("saved records survive the file", () => assert.deepEqual(fromJson<PaymentRecord[]>(toJson(file.records)), records));

await t("CSV: formulas in public names are text, commas and quotes are escaped", () => {
  for (const bad of ["=1+1", "+1", "-1", "@x", "\tx", " =1"]) assert.match(csvCell(bad), /^"?'/);
  assert.equal(csvCell('A, "B"'), '"A, ""B"""');
  assert.equal(csvCell(-5), "-5");
  assert.equal(toCsv([["a", "b"], ["=x", 1]]), "a,b\r\n'=x,1");
});
