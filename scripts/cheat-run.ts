// Prepares the data for the web app's "Try to cheat" button.
//
// A separate demo run with two workers: worker A is paid, worker B's item
// stays Pending, so the run stays Funded. For B we save one underpayment (one
// unit short, real proof, fresh sigma). A visitor's browser submits it from a
// new friendbot account and sees the contract's error 20.
//
// Never published: the vault's spending key (discarded when this script
// ends, so nobody can ever pay B) and any exact payment for B. Simulation of
// an exact payment would send it to an RPC node, so the footprint and
// resources for B come from A's real settle transaction, with A's item key and
// token-account key swapped for B's.
//
// Before saving, the script submits the saved underpayment once from a fresh
// account and checks that it fails on chain with error 20.
// Writes deployments/<profile>.cheat.json.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Address, Keypair, xdr } from "@stellar/stellar-sdk";
import { Rpc, TxFailed, auditorKey, buildPayment, confidentialAccount, hex, keypairSigner, opensCommitment, toBytes32 } from "@payday/core";
import { destroyProvers, nodeProvers } from "@payday/core/node";
import { createCompany, fundRun, hire, mintTestDollars, newWorker, openRun, settle, type Ctx } from "@payday/cli/payroll";
import { probeFee } from "@payday/cli/preflight";
import { NETWORK, ROOT, friendbotFund, link, loadDeployment } from "./lib/net.ts";

const started = Date.now();
const log = (s: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(3)}s] ${s}`);

type LedgerKey = xdr.LedgerKey & { contractData?: { contract: unknown; key: xdr.ScVal; durability: unknown } };

/** Replaces a vault Item(period, a) key with Item(period, b), and token Account(A) with Account(B). */
function swapKeys(data: xdr.SorobanTransactionData, vault: string, token: string, period: number, a: { id: number; worker: string }, b: { id: number; worker: string }) {
  const vaultSc = new Address(vault).toScAddress();
  const tokenSc = new Address(token).toScAddress();
  const same = (x: unknown, y: unknown) => (x as { toXDR(f: string): string }).toXDR("base64") === (y as { toXDR(f: string): string }).toXDR("base64");
  const itemKey = (id: number) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Item"), xdr.ScVal.scvU32(period), xdr.ScVal.scvU32(id)]);
  const accountKey = (w: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Account"), new Address(w).toScVal()]);
  let swapped = 0;
  const fp = (data as unknown as { resources: { footprint: { readOnly: LedgerKey[]; readWrite: LedgerKey[] } } }).resources.footprint;
  const map = (keys: LedgerKey[]) =>
    keys.map((k) => {
      const cd = k.contractData;
      if (!cd) return k;
      let nk: xdr.ScVal | undefined;
      if (same(cd.contract, vaultSc) && same(cd.key, itemKey(a.id))) nk = itemKey(b.id);
      if (same(cd.contract, tokenSc) && same(cd.key, accountKey(a.worker))) nk = accountKey(b.worker);
      if (!nk) return k;
      swapped++;
      return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: cd.contract as never, key: nk, durability: cd.durability as never })) as LedgerKey;
    });
  fp.readOnly = map(fp.readOnly);
  fp.readWrite = map(fp.readWrite);
  return swapped;
}

export async function cheatRun(): Promise<void> {
  const dep = loadDeployment();
  const rpc = await new Rpc(NETWORK.rpc).init();
  const provers = nodeProvers();
  const ctx: Ctx = { rpc, dep, provers, friendbot: NETWORK.friendbot, explorer: NETWORK.explorer, log };
  const PERIOD = 202612;
  try {
    const co = await createCompany(ctx, "Try To Cheat Co");
    log(`cheat run company, vault ${co.vault}: ${link(co.createdTx)}`);
    const [wa, wb] = await Promise.all([newWorker(ctx), newWorker(ctx)]);
    const a = await hire(ctx, co, wa!, 3_000_0000000n, PERIOD);
    const b = await hire(ctx, co, wb!, 4_000_0000000n, PERIOD);
    await openRun(ctx, co, PERIOD, BigInt(Math.floor(Date.now() / 1000) + 365 * 86400));
    await mintTestDollars(ctx, co.employer, a.v + b.v);
    await fundRun(ctx, co, PERIOD, [a, b]);
    const paidA = await settle(ctx, co, PERIOD, a);
    log(`worker A paid: ${link(paidA.hash)}; worker B stays Pending`);

    // B's underpayment, built on the vault's current state, fresh sigma.
    const vaultAcct = await confidentialAccount(rpc, dep.contracts.token, co.vault);
    if (!opensCommitment(co.state, vaultAcct.spendable)) throw new Error("vault state out of sync");
    const wbAcct = await confidentialAccount(rpc, dep.contracts.token, b.worker.address);
    const under = await buildPayment(provers, {
      vaultKeys: co.vaultKeys,
      state: co.state,
      amount: b.v - 1n,
      rA: b.rA,
      workerPvk: wbAcct.viewingKey,
      auditorRecipient: await auditorKey(rpc, dep.contracts.auditors, wbAcct.auditorId),
      auditorSender: await auditorKey(rpc, dep.contracts.auditors, vaultAcct.auditorId),
    });

    // Footprint and resources from A's real settle, keys swapped to B's.
    const data = paidA.sorobanData!;
    const swapped = swapKeys(data, co.vault, dep.contracts.token, PERIOD, { id: a.id, worker: a.worker.address }, { id: b.id, worker: b.worker.address });
    if (swapped !== 2) throw new Error(`expected to swap 2 footprint keys, swapped ${swapped}`);
    const res = (data as unknown as { resources: { instructions: number } }).resources;
    res.instructions = Math.ceil(res.instructions * 1.2);
    const sorobanData = (data as unknown as { toXDR(f: string): string }).toXDR("base64");

    // Try it once, as a visitor would: a new friendbot account submits it.
    const visitor = Keypair.random();
    await friendbotFund(visitor.publicKey());
    let testTx = "";
    let code: number | undefined;
    try {
      await rpc.sendPrepared(keypairSigner(visitor), co.vc.settleOp(PERIOD, b.id, under.transferData, under.delta), xdr.SorobanTransactionData.fromXDR(sorobanData, "base64"), "cheat test");
      throw new Error("the underpayment was accepted");
    } catch (e) {
      if (!(e instanceof TxFailed) || !e.hash) throw e;
      testTx = e.hash;
      code = e.contractError;
    }
    log(`saved underpayment submitted once: ${link(testTx)} → ${code !== undefined ? `Error(Contract, #${code})` : "generic failure"}`);
    const item = (await co.vc.items(PERIOD)).find((i) => i.agreement_id === b.id)!;
    if (item.status !== 0) throw new Error("item B is not Pending");

    const out = {
      purpose: "Try to cheat: submit this underpayment from any funded account; the vault must reject it with error 20.",
      network: dep.network.passphrase,
      vault: co.vault,
      period: PERIOD,
      agreement_id: b.id,
      worker: b.worker.address,
      paid_item: { agreement_id: a.id, tx: link(paidA.hash) },
      transfer_data_base64: Buffer.from(under.transferData).toString("base64"),
      delta_hex: hex(toBytes32(under.delta)),
      soroban_data_base64: sorobanData,
      footprint_source: "worker A's settle transaction, with A's Item and token Account keys swapped for B's",
      underpaid_by_units: 1,
      expected_contract_error: 20,
      test_submission: { tx: link(testTx), contract_error: code ?? null },
      probe_fee_at_save: String(await probeFee(rpc, dep, visitor.publicKey())),
      probe_note: "Resource fee (stroops) of the fee probe when this data was saved. Clients scale soroban_data's resource fee by the current probe price.",
      created_at: new Date().toISOString(),
    };
    writeFileSync(join(ROOT, "deployments/testnet-demo.cheat.json"), JSON.stringify(out, null, 2) + "\n");
    log("wrote deployments/testnet-demo.cheat.json; the vault key is discarded with this process");
    if (code !== 20) throw new Error(`expected error 20 on chain, got ${code ?? "a generic failure"}`);
  } finally {
    await destroyProvers(provers);
  }
}

if (process.argv[1]?.endsWith("cheat-run.ts")) await cheatRun();
