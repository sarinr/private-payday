// Measures a full-size roster on testnet with real proofs: the 25th offer,
// open_run, fund_run and the last settle at MAX_ACTIVE = 25, against the
// network's current per-transaction limits. Before the last settle it submits
// an underpayment (one unit short, real proof, fresh sigma) so that it fails
// on chain; its footprint and resources come from simulating a valid settle
// for the same item.
//
// Writes deployments/<profile>.measurements.json. Prints no salary or secret.
// Usage: pnpm run measure:testnet [--workers 25]
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Rpc, type Sent } from "@payday/core";
import { destroyProvers, nodeProvers } from "@payday/core/node";
import { createCompany, fundRun, hire, mintTestDollars, newWorker, openRun, rejectedPaymentOnChain, settle, type Ctx, type Hire, type Worker } from "@payday/cli/payroll";
import { fetchLimits } from "./limits.ts";
import { NETWORK, ROOT, link, loadDeployment } from "./lib/net.ts";

const N = Number(process.argv[process.argv.indexOf("--workers") + 1] || 25) || 25;
const PERIOD = 202612;
const started = Date.now();
const log = (s: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)}s] ${s}`);

const dep = loadDeployment();
const rpc = await new Rpc(NETWORK.rpc).init();
const provers = nodeProvers();
const ctx: Ctx = { rpc, dep, provers, friendbot: NETWORK.friendbot, explorer: NETWORK.explorer, log };
const limits = await fetchLimits(NETWORK.rpc);

interface Measured {
  tx: string;
  cpu_insn: number;
  mem_byte: number;
  read_entries: number;
  write_entries: number;
  read_bytes: number;
  write_bytes: number;
  event_bytes: number;
  footprint_read_only: number;
  footprint_read_write: number;
  tx_envelope_bytes: number;
  fee_charged_stroops: string;
}

async function measure(s: Sent): Promise<Measured> {
  const { metrics: m } = await rpc.coreMetrics(s.hash);
  const fp = (s.sorobanData as unknown as { resources: { footprint: { readOnly: unknown[]; readWrite: unknown[] } } } | undefined)?.resources.footprint;
  return {
    tx: link(s.hash),
    cpu_insn: m.cpu_insn ?? NaN,
    mem_byte: m.mem_byte ?? NaN,
    read_entries: m.read_entry ?? NaN,
    write_entries: m.write_entry ?? NaN,
    read_bytes: m.ledger_read_byte ?? NaN,
    write_bytes: m.ledger_write_byte ?? NaN,
    event_bytes: m.emit_event_byte ?? NaN,
    footprint_read_only: fp?.readOnly.length ?? NaN,
    footprint_read_write: fp?.readWrite.length ?? NaN,
    tx_envelope_bytes: s.envelopeBytes,
    fee_charged_stroops: s.feeCharged,
  };
}

function againstLimits(m: Measured) {
  const L = limits;
  const pct = (used: number, limit: number) => Math.round((used / limit) * 1000) / 10;
  return {
    cpu: pct(m.cpu_insn, L.txMaxInstructions!),
    memory: pct(m.mem_byte, L.txMemoryLimit!),
    footprint_entries: pct(m.footprint_read_only + m.footprint_read_write, L.txMaxFootprintEntries!),
    read_entries_vs_disk_limit: pct(m.read_entries, L.txMaxDiskReadEntries!),
    write_entries: pct(m.write_entries, L.txMaxWriteLedgerEntries!),
    write_bytes: pct(m.write_bytes, L.txMaxWriteBytes!),
    events: pct(m.event_bytes, L.txMaxContractEventsSizeBytes!),
    tx_size: pct(m.tx_envelope_bytes, L.txMaxSizeBytes!),
  };
}

log(`max roster run: ${N} workers, deployment ${dep.contracts.factory}`);
const co = await createCompany(ctx, "Max Roster Co");
log(`company created, vault ${co.vault}: ${link(co.createdTx)}`);

// Workers: fund and prove one at a time (one prover), register in parallel.
const workers: Worker[] = [];
for (let i = 0; i < N; i += 5) {
  const batch = await Promise.all(Array.from({ length: Math.min(5, N - i) }, () => newWorker(ctx)));
  workers.push(...batch);
  log(`workers registered: ${workers.length}/${N}`);
}

const hires: Hire[] = [];
let lastOffer: Sent | undefined;
for (const [i, w] of workers.entries()) {
  const v = 1_000_0000000n + BigInt(i) * 10n; // test salaries
  const h = await hire(ctx, co, w, v, PERIOD);
  hires.push(h);
  if (i === N - 1) lastOffer = { hash: h.offerTx } as Sent;
}
log(`agreements offered, opened by workers and accepted: ${hires.length}`);

// Re-send nothing: re-read the 25th offer's resources from chain.
const offerTx = await rpc.server.getTransaction(lastOffer!.hash);
const offerEnv = (offerTx as unknown as { envelopeXdr: { toXDR(f: "base64"): string; v1?: { tx?: { ext?: { sorobanData?: unknown } } } } }).envelopeXdr;
const offerSent: Sent = {
  hash: lastOffer!.hash,
  ledger: 0,
  feeCharged: String((offerTx as unknown as { resultXdr: { feeCharged: bigint } }).resultXdr.feeCharged),
  sorobanData: offerEnv.v1?.tx?.ext?.sorobanData as never,
  envelopeBytes: Buffer.from(offerEnv.toXDR("base64"), "base64").length,
};

const payBy = BigInt(Math.floor(Date.now() / 1000) + 7 * 86400);
const open = await openRun(ctx, co, PERIOD, payBy);
log(`open_run: ${link(open.hash)}`);
const total = hires.reduce((s, h) => s + h.v, 0n);
await mintTestDollars(ctx, co.employer, total);
const fund = await fundRun(ctx, co, PERIOD, hires);
log(`fund_run: ${link(fund.hash)}`);

let lastSettle: Sent | undefined;
let rejection: Awaited<ReturnType<typeof rejectedPaymentOnChain>> | undefined;
for (const [i, h] of hires.entries()) {
  if (i === N - 1) {
    rejection = await rejectedPaymentOnChain(ctx, co, PERIOD, h);
    log(`underpayment submitted: ${rejection.txHash ? link(rejection.txHash) : "not submitted"} (on chain: ${rejection.onChainDiagnostic})`);
  }
  const s = await settle(ctx, co, PERIOD, h);
  if (i === N - 1) lastSettle = s;
  if ((i + 1) % 5 === 0) log(`settled ${i + 1}/${N}`);
}
const run = await co.vc.run(PERIOD);
log(`run status ${run.status} (3 = Settled), settled ${run.settled}/${run.roster_len}`);

const rows: Record<string, Measured & { pct_of_limit: ReturnType<typeof againstLimits> }> = {};
for (const [name, s] of [["offer_agreement (25th)", offerSent], ["open_run (25)", open], ["fund_run (25)", fund], ["settle (last of 25)", lastSettle!]] as const) {
  const m = await measure(s);
  rows[name] = { ...m, pct_of_limit: againstLimits(m) };
}
const over70 = Object.entries(rows).flatMap(([name, r]) => Object.entries(r.pct_of_limit).filter(([, p]) => p > 70).map(([k, p]) => `${name}: ${k} ${p}%`));

const out = {
  deployment: process.env.PAYDAY_DEPLOYMENT ?? dep.profile,
  measured_at: new Date().toISOString(),
  workers: N,
  vault: co.vault,
  period: PERIOD,
  run_status: run.status,
  limits: Object.fromEntries(Object.entries(limits).filter(([k]) => k.startsWith("tx"))),
  operations: rows,
  above_70_percent: over70,
  rejected_underpayment: rejection,
  elapsed_seconds: Math.round((Date.now() - started) / 1000),
};
const outName = "deployments/testnet-demo.measurements.json";
writeFileSync(join(ROOT, outName), JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
console.table(Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, { cpu: r.cpu_insn, mem: r.mem_byte, reads: r.read_entries, writes: r.write_entries, footprint: r.footprint_read_only + r.footprint_read_write, write_bytes: r.write_bytes, events: r.event_bytes, tx_bytes: r.tx_envelope_bytes }])));
console.log(over70.length ? `ABOVE 70%: ${over70.join("; ")}` : "every operation is at or below 70% of every limit");
await destroyProvers(provers);
