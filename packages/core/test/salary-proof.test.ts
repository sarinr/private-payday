// Salary proof: a file is checked only against (fake) chain data.
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { checkSalaryProof, commit, makeSalaryProof, pointBytes, readPolicy, SALARY_PROOF_MAX_BYTES, TxFailed, type Deployment, type Rpc } from "../src/index.ts";
import { check } from "./harness.ts";

const cid = () => StrKey.encodeContract(Keypair.random().rawPublicKey());
const gid = () => Keypair.random().publicKey();
const NET = "Test SDF Network ; September 2015";
const dep: Deployment = {
  profile: "testnet-demo", network: { name: "testnet", rpc: "", passphrase: NET, protocol: 30 }, reclaim_delay_secs: 300,
  contracts: { underlying: cid(), underlying_kind: "", verifier: cid(), auditors: cid(), token: cid(), factory: cid() },
  wasm_hashes: { payday_vault: "ab".repeat(32) }, verification_keys_sha256: {}, auditor0_public_key: "",
};
const VAULT = cid(), WORKER = gid(), OTHER = gid();
const V = 3_250_0000000n, RA = 0x1234567890abcdefn;
const C = pointBytes(commit(V, RA));
const C2 = pointBytes(commit(4_100_0000000n, 777n));

interface Chain { down?: boolean; status?: number; code?: string; isCompany?: boolean }
function fakeRpc(o: Chain = {}): Rpc {
  const items: Record<number, unknown[]> = {
    202612: [{ agreement_id: 1, worker: WORKER, c_agreed: C, status: o.status ?? 1 }, { agreement_id: 2, worker: OTHER, c_agreed: C2, status: 1 }],
    202701: [{ agreement_id: 2, worker: OTHER, c_agreed: C2, status: 1 }],
  };
  const notFound = (code: number) => new TxFailed(`Error(Contract, #${code})`, undefined, code);
  return {
    contractWasmHash: async () => { if (o.down) throw new Error("fetch failed"); return o.code ?? dep.wasm_hashes.payday_vault; },
    view: async (id: string, fn: string, args: unknown[] = []) => {
      if (o.down) throw new Error("fetch failed");
      const n = (i: number) => Number((args[i] as unknown as { u32: number }).u32);
      if (fn === "is_company") return id === dep.contracts.factory && (o.isCompany ?? true);
      if (fn === "get_agreement") {
        const a = n(0);
        if (a === 1) return { id: 1, worker: WORKER, c_agreed: C };
        if (a === 2) return { id: 2, worker: OTHER, c_agreed: C2 };
        throw notFound(4);
      }
      if (fn === "get_items") { const p = n(0); if (!items[p]) throw notFound(15); return items[p]; }
      if (fn === "get_company") return { name: "Guest Co", employer: gid(), usdc: dep.contracts.underlying };
      if (fn === "symbol") return "PTD";
      if (fn === "decimals") return 7;
      throw new Error(`unexpected ${fn}`);
    },
  } as unknown as Rpc;
}

const base = { network: NET, factory: dep.contracts.factory, vault: VAULT, period: 202612, agreement_id: 1, worker: WORKER, v: V, rA: RA };
const file = (over: Partial<typeof base> = {}) => makeSalaryProof({ ...base, ...over });
const run = (text: string, o?: Chain) => checkSalaryProof(fakeRpc(o), [dep], text);

const saved = { ...readPolicy };
readPolicy.delayMs = () => 0;

const ok = await run(file());
check("valid proof → PAID with worker, company, month and amount", ok.result === "PAID" && ok.worker === WORKER && ok.company.name === "Guest Co" && ok.period === 202612 && ok.amount === V && ok.asset.symbol === "PTD");
check("the file holds no key: only the listed fields", Object.keys(JSON.parse(file())).sort().join() === "agreement_id,factory,kind,network,period,r_a,v,vault,version,worker");
check("amount changed by one unit → does not match", (await run(file({ v: V + 10n }))).result === "MISMATCH");
{
  const t = JSON.parse(file());
  t.v = (V + 1n).toString();
  check("amount changed by one base unit (not a multiple of 10) → does not match", (await run(JSON.stringify(t))).result === "MISMATCH");
}
check("r_a changed → does not match", (await run(file({ rA: RA + 1n }))).result === "MISMATCH");
check("another worker's address → does not match", (await run(file({ worker: OTHER }))).result === "MISMATCH");
check("another agreement → does not match", (await run(file({ agreement_id: 2 }))).result === "MISMATCH");
check("an agreement that does not exist → does not match", (await run(file({ agreement_id: 9 }))).result === "MISMATCH");
check("another period whose run has no item for it → does not match", (await run(file({ period: 202701 }))).result === "MISMATCH");
check("a period with no run → not paid yet", (await run(file({ period: 202702 }))).result === "NOT_PAID");
check("unpaid item → not paid yet", (await run(file(), { status: 0 })).result === "NOT_PAID");
check("unknown factory → does not match", (await run(file({ factory: cid() }))).result === "MISMATCH");
check("another network → does not match", (await run(file({ network: "Public Global Stellar Network ; September 2015" }))).result === "MISMATCH");
check("vault not created by the factory → does not match", (await run(file(), { isCompany: false })).result === "MISMATCH");
check("vault running other code → does not match", (await run(file(), { code: "cd".repeat(32) })).result === "MISMATCH");
const down = await run(file(), { down: true });
check("RPC failure → could not check", down.result === "COULD_NOT_CHECK");
for (const [name, text] of [
  ["not JSON", "{oops"],
  ["an array", "[]"],
  ["another kind", JSON.stringify({ ...JSON.parse(file()), kind: "payday-wallet-backup" })],
  ["an extra field", JSON.stringify({ ...JSON.parse(file()), c_agreed: "00" })],
  ["a missing field", JSON.stringify({ ...JSON.parse(file()), r_a: undefined })],
  ["a bad address", JSON.stringify({ ...JSON.parse(file()), vault: "CNOTANADDRESS" })],
  ["a bad month", JSON.stringify({ ...JSON.parse(file()), period: 202613 })],
  ["a negative salary", JSON.stringify({ ...JSON.parse(file()), v: "-5" })],
  ["oversized", file() + " ".repeat(SALARY_PROOF_MAX_BYTES)],
] as const) {
  const r = await run(text);
  check(`malformed file (${name}) → invalid file`, r.result === "INVALID_FILE");
}
Object.assign(readPolicy, saved);
