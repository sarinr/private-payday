// Extends the lifetime of everything verification and the underpay target read, in every known deployment;
// archived entries are restored first. Prints the cost; --yes submits. Usage: pnpm keepalive:testnet [--days 60] [--only <profiles>] [--yes]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Contract, Keypair, Operation, SorobanDataBuilder, TransactionBuilder, rpc as rpcNs, xdr } from "@stellar/stellar-sdk";
import { Rpc, keypairSigner, sc, type SavedRun } from "@payday/core";
import { CIRCUIT_IDS } from "@payday/core";
import { NETWORK, ROOT, deploymentPath, friendbotFund, link, loadDeployment } from "./lib/net.ts";

const days = Number(process.argv[process.argv.indexOf("--days") + 1]) || 60;
const go = process.argv.includes("--yes");
// At 4 s per ledger, the fastest close time the contracts assume, so the lifetime is at least `days`.
const LEDGERS_PER_DAY = 21_600;

const rpc = await new Rpc(NETWORK.rpc).init();
const keys = new Map<string, xdr.LedgerKey>();
const add = (k: xdr.LedgerKey) => keys.set((k as unknown as { toXDR(f: string): string }).toXDR("base64"), k);

async function footprintOf(contract: string, fn: string, args: xdr.ScVal[] = []) {
  try {
    const sim = await rpc.simulate(new Contract(contract).call(fn, ...args));
    const d = sim.transactionData.build() as unknown as { resources: { footprint: { readOnly: xdr.LedgerKey[]; readWrite: xdr.LedgerKey[] } } };
    for (const k of [...d.resources.footprint.readOnly, ...d.resources.footprint.readWrite]) add(k);
  } catch (e) {
    console.warn(`  skipped ${fn} on ${contract}: ${String((e as Error).message).slice(0, 120)}`);
  }
}

const saved: SavedRun[] = [];
const runsDir = join(ROOT, "deployments/runs");
if (existsSync(runsDir)) {
  for (const f of readdirSync(runsDir).filter((x) => x.endsWith(".json"))) saved.push(JSON.parse(readFileSync(join(runsDir, f), "utf8")) as SavedRun);
}
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1]!.split(",") : null;
const deps = ["testnet-demo-v02", "testnet-circle-v02", "testnet-demo", "testnet-circle"].filter((p) => existsSync(deploymentPath(p)) && (!only || only.includes(p))).map((p) => loadDeployment(p));
for (const d of deps) {
  const runs = saved.filter((s) => s.token === d.contracts.token).map((s) => ({ vault: s.vault, period: s.period }));
  const cheatPath = join(ROOT, `deployments/${d.profile}.cheat.json`);
  if (existsSync(cheatPath)) {
    const c = JSON.parse(readFileSync(cheatPath, "utf8"));
    runs.push({ vault: c.vault, period: c.period });
  }
  console.log(`${d.profile}: collecting keys for ${runs.length} run(s) and the shared contracts`);
  const C = d.contracts;
  await footprintOf(C.factory, "config");
  await footprintOf(C.underlying, "decimals");
  for (const [, id] of Object.entries(CIRCUIT_IDS)) await footprintOf(C.verifier, "get_verification_key", [sc.u32(id)]);
  await footprintOf(C.auditors, "get_key", [sc.u32(0)]);
  for (const { vault, period } of runs) {
    await footprintOf(C.factory, "is_company", [sc.addr(vault)]);
    await footprintOf(vault, "get_company");
    await footprintOf(vault, "get_run", [sc.u32(period)]);
    await footprintOf(vault, "get_items", [sc.u32(period)]);
    await footprintOf(vault, "live_agreements");
    await footprintOf(vault, "get_checks");
    const items = await rpc.view<{ agreement_id: number; worker: string }[]>(vault, "get_items", [sc.u32(period)]).catch(() => []);
    const company = await rpc.view<{ auditor_id: number }>(vault, "get_company").catch(() => null);
    if (company) await footprintOf(C.auditors, "get_key", [sc.u32(company.auditor_id)]);
    await footprintOf(C.token, "confidential_balance", [sc.addr(vault)]);
    for (const it of items) {
      await footprintOf(vault, "get_agreement", [sc.u32(it.agreement_id)]);
      await footprintOf(vault, "get_sealed_terms", [sc.u32(it.agreement_id)]);
      await footprintOf(C.token, "confidential_balance", [sc.addr(it.worker)]);
    }
  }
  // The vault code is read by no view.
  for (const hash of Object.values(d.wasm_hashes)) {
    add(xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, "hex") as never })));
  }
}

const all = [...keys.values()];
const entries = await rpc.server.getLedgerEntries(...all);
const latest = entries.latestLedger;
const archivedKeys = all.filter((k) => {
  const e = entries.entries.find((x) => (x.key as unknown as { toXDR(f: string): string }).toXDR("base64") === (k as unknown as { toXDR(f: string): string }).toXDR("base64"));
  return !e || (e.liveUntilLedgerSeq ?? 0) < latest;
});
console.log(`${all.length} ledger keys, ${archivedKeys.length} archived or missing`);

const payer = Keypair.random();
await friendbotFund(payer.publicKey());
const signer = keypairSigner(payer);
const extendTo = days * LEDGERS_PER_DAY;

async function priced(op: xdr.Operation, fp: xdr.LedgerKey[], readOnly: boolean) {
  const source = await rpc.server.getAccount(payer.publicKey());
  const data = new SorobanDataBuilder();
  if (readOnly) data.setReadOnly(fp);
  else data.setReadWrite(fp);
  const tx = new TransactionBuilder(source, { fee: "100", networkPassphrase: rpc.passphrase, sorobanData: data.build() }).addOperation(op).setTimeout(300).build();
  const sim = await rpc.server.simulateTransaction(tx);
  if (rpcNs.Api.isSimulationError(sim)) throw new Error(sim.error);
  return { tx, sim: sim as rpcNs.Api.SimulateTransactionSuccessResponse };
}

// Batches of at most 100 keys per transaction.
const batches = <T>(xs: T[], n = 100) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
let total = 0n;
const plan: { label: string; op: xdr.Operation; fp: xdr.LedgerKey[]; readOnly: boolean; fee: bigint }[] = [];
for (const b of batches(archivedKeys)) {
  const op = Operation.restoreFootprint({});
  const { sim } = await priced(op, b, false);
  plan.push({ label: `restore ${b.length} entries`, op, fp: b, readOnly: false, fee: BigInt(sim.minResourceFee) });
}
for (const b of batches(all)) {
  const op = Operation.extendFootprintTtl({ extendTo });
  try {
    const { sim } = await priced(op, b, true);
    plan.push({ label: `extend ${b.length} entries to ${days} days`, op, fp: b, readOnly: true, fee: BigInt(sim.minResourceFee) });
  } catch (e) {
    console.warn(`  cannot price extension (archived entries must be restored first): ${String((e as Error).message).slice(0, 160)}`);
  }
}
for (const p of plan) {
  total += p.fee;
  console.log(`  ${p.label}: ${(Number(p.fee) / 1e7).toFixed(2)} XLM`);
}
console.log(`estimated total: ${(Number(total) / 1e7).toFixed(2)} XLM (resource fees from simulation; 1 XLM = 10^7 stroops)`);
async function liveUntil(when: string) {
  const got = await rpc.server.getLedgerEntries(...all);
  const until = Math.min(...got.entries.map((e) => e.liveUntilLedgerSeq ?? 0));
  const days = (until - got.latestLedger) / LEDGERS_PER_DAY;
  console.log(`${when}: earliest live-until ledger ${until}, at least ${days.toFixed(1)} days (${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)} or later)`);
}
await liveUntil("now");
if (!go) {
  console.log("dry run: nothing submitted. Re-run with --yes to pay and submit.");
  process.exit(0);
}
for (const p of plan) {
  const { tx, sim } = await priced(p.op, p.fp, p.readOnly);
  const assembled = rpcNs.assembleTransaction(tx, sim).build();
  const sent = await rpc.server.sendTransaction(TransactionBuilder.fromXDR(await signer.sign(assembled.toXDR(), rpc.passphrase), rpc.passphrase));
  const got = await rpc.server.pollTransaction(sent.hash, { attempts: 60 });
  console.log(`  ${p.label}: ${got.status} ${link(sent.hash)}`);
}
await liveUntil("after");
