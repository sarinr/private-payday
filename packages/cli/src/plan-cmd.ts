// payday prepare | check | pay | send | fund | routes. A secret is read from a file (mode 600),
// never from the command line, and never printed.
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Contract, Keypair, xdr } from "@stellar/stellar-sdk";
import {
  BalanceUnknown,
  CCTP,
  DEPOSIT_FOR_BURN_WITH_HOOK_ABI,
  FUNDING_CHAINS,
  Rpc,
  VaultClient,
  auditorKey,
  confidentialAccount,
  StillOnItsWay,
  alreadyDelivered,
  waitForAttestation,
  fetchFeeBps,
  keypairSigner,
  newAccountKeys,
  planBurn,
  planUploadScVal,
  preparePlan,
  readVaultState,
  scValToNative,
  selectDeployment,
  sendPrivately,
  uploadBatches,
  type Deployment,
  txLink,
} from "@payday/core";
import { destroyProvers, nodeProvers } from "@payday/core/node";
import { KNOWN_DEPLOYMENTS } from "./verify-cmd.ts";

const ROOT = new URL("../../..", import.meta.url).pathname;
const tx = txLink;

/** Employer key file written by the demo or the app: { employerSecret, vaultRoot, salaries: [{ agreement_id, v, rA }] } (hex for vaultRoot and rA). */
export interface EmployerFile {
  vault: string;
  employerSecret: string;
  vaultRoot: string;
  salaries: { agreement_id: number; v: string; rA: string }[];
}

function readSecretFile<T>(path: string): T {
  const mode = statSync(path).mode & 0o077;
  if (mode) throw new Error(`${path} can be read by other users; run chmod 600 ${path}`);
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function writeSecretFile(path: string, data: unknown) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(data, null, 1) + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
}

async function deploymentOf(rpc: Rpc, vault: string): Promise<Deployment> {
  const known = KNOWN_DEPLOYMENTS.map((f) => join(ROOT, "deployments", f)).filter((p) => existsSync(p)).map((p) => JSON.parse(readFileSync(p, "utf8")) as Deployment);
  const c = await selectDeployment(rpc, known, vault);
  if (c.kind === "known") return c.dep;
  if (c.kind === "could_not_check") throw new Error(`could not check who created ${vault}: Stellar RPC did not answer when reading ${c.what}. Try again in a minute.`);
  throw new Error(`${vault} is not a vault from a known factory`);
}

/** A fee account for steps that need nobody's permission (upload, check, pay, deliver). */
async function feeAccount(rpc: Rpc) {
  const path = join(ROOT, ".secrets/cli-fee-account.json");
  if (!existsSync(path)) {
    const kp = Keypair.random();
    const r = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
    if (!r.ok) throw new Error(`friendbot could not fund a fee account (HTTP ${r.status})`);
    writeSecretFile(path, { secret: kp.secret(), note: "testnet fee account for the CLI" });
    await rpc.waitForAccount(kp.publicKey());
  }
  const kp = Keypair.fromSecret(readSecretFile<{ secret: string }>(path).secret);
  return keypairSigner(kp);
}

const flag = (argv: string[], name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

/** Why the vault's balance can't be opened, for a CLI that keeps no state between runs. */
export function vaultProblem(e: unknown): unknown {
  if (!(e instanceof BalanceUnknown)) return e;
  return new Error(
    "the vault's balance can't be opened: something changed it longer ago than Stellar RPC keeps events (about 7 days), such as an earlier payday, " +
      "or money that somebody sent to the vault and a later funding added to it. The CLI keeps no state between runs: prepare this payday in the web app, in a browser that kept the vault's state or with an employer backup. Nothing was signed",
  );
}

/** payday prepare <vault> <period> --keys <employer file>: prepares and signs the plan, then uploads and checks it. */
export async function prepareCommand(argv: string[]): Promise<number> {
  const [vault, p] = argv;
  const keysPath = flag(argv, "keys");
  if (!vault || !p || !keysPath) throw new Error("usage: payday prepare <vault> <period> --keys <employer file, mode 600>");
  const period = Number(p);
  const ef = readSecretFile<EmployerFile>(keysPath);
  const rpc = await new Rpc(process.env.RPC_URL ?? "https://soroban-testnet.stellar.org").init();
  const dep = await deploymentOf(rpc, vault);
  const T = dep.contracts.token;
  const vc = new VaultClient(rpc, vault);
  const vk = newAccountKeys(T, BigInt("0x" + ef.vaultRoot));
  const acct = await confidentialAccount(rpc, T, vault);
  const { state } = await readVaultState(rpc, T, vault, vk.vk).catch((e) => {
    throw vaultProblem(e);
  });
  const items = await vc.items(period);
  const kAudS = await auditorKey(rpc, dep.contracts.auditors, acct.auditorId);
  const provers = nodeProvers();
  try {
    const plan = await preparePlan(provers, {
      vaultKeys: vk,
      state,
      auditorSender: kAudS,
      items: await Promise.all(items.map(async (it) => {
        const s = ef.salaries.find((x) => x.agreement_id === it.agreement_id);
        if (!s) throw new Error(`no salary for agreement ${it.agreement_id} in the key file`);
        const w = await confidentialAccount(rpc, T, it.worker);
        return { agreementId: it.agreement_id, amount: BigInt(s.v), rA: BigInt("0x" + s.rA), workerPvk: w.viewingKey, auditorRecipient: await auditorKey(rpc, dep.contracts.auditors, w.auditorId) };
      })),
      onProof: (i) => console.log(`prepared payment ${i + 1} of ${items.length}`),
    });
    const emp = keypairSigner(Keypair.fromSecret(ef.employerSecret));
    const s = await rpc.send(emp, vc.signPlanOp(period, plan.payments.map((x) => x.agreementId), plan.payments.map((x) => x.hash)), "sign_plan");
    console.log(`plan signed by the employer: ${tx(s.hash)}`);
    const fee = await feeAccount(rpc);
    for (const b of uploadBatches(plan.payments.length)) {
      const u = await rpc.send(fee, vc.uploadPlanOp(b.map((i) => planUploadScVal(i, plan.payments[i]!))), "upload_plan");
      console.log(`uploaded ${b[0]! + 1}-${b[b.length - 1]! + 1}: ${tx(u.hash)}`);
    }
  } finally {
    await destroyProvers(provers);
  }
  return checkCommand([vault]);
}

/** payday check <vault>: anyone checks the uploaded plan; arms it when every payment passes. */
export async function checkCommand(argv: string[]): Promise<number> {
  const [vault] = argv;
  if (!vault) throw new Error("usage: payday check <vault>");
  const rpc = await new Rpc(process.env.RPC_URL ?? "https://soroban-testnet.stellar.org").init();
  const vc = new VaultClient(rpc, vault);
  let plan = await vc.plan();
  if (!plan) return console.log("no plan"), 1;
  const fee = await feeAccount(rpc);
  while (plan && plan.armed_at === 0n) {
    const s = await rpc.send(fee, vc.checkPlanOp(Math.min(3, plan.ids.length - plan.checked)), "check_plan");
    console.log(`checked to ${Number(scValToNative(s.returnValue!))}: ${tx(s.hash)}`);
    plan = await vc.plan();
  }
  console.log(`armed; payday ${new Date(Number(plan!.pay_by) * 1000).toISOString()}`);
  return 0;
}

/** payday pay <vault>: anyone, on or after payday, pays the armed plan. */
export async function payCommand(argv: string[]): Promise<number> {
  const [vault] = argv;
  if (!vault) throw new Error("usage: payday pay <vault>");
  const rpc = await new Rpc(process.env.RPC_URL ?? "https://soroban-testnet.stellar.org").init();
  const vc = new VaultClient(rpc, vault);
  let plan = await vc.plan();
  if (!plan) return console.log("no plan"), 1;
  const fee = await feeAccount(rpc);
  while (plan) {
    const s = await rpc.send(fee, vc.payPlanOp(Math.min(3, plan.ids.length - plan.paid)), "pay_plan");
    console.log(`paid to ${Number(scValToNative(s.returnValue!))} of ${plan.ids.length}: ${tx(s.hash)}`);
    plan = await vc.plan();
  }
  return 0;
}

/** payday send --keys <worker file> --to <G…> --amount <base units>: a private send. */
export async function sendCommand(argv: string[]): Promise<number> {
  const keysPath = flag(argv, "keys");
  const to = flag(argv, "to");
  const amount = flag(argv, "amount");
  if (!keysPath || !to || !amount) throw new Error("usage: payday send --keys <worker file: { secret, root, token, auditors }> --to <G…> --amount <base units>");
  const wf = readSecretFile<{ secret: string; root: string; token: string; auditors: string }>(keysPath);
  const rpc = await new Rpc(process.env.RPC_URL ?? "https://soroban-testnet.stellar.org").init();
  const kp = Keypair.fromSecret(wf.secret);
  const provers = nodeProvers();
  try {
    const r = await sendPrivately(rpc, provers.transfer, { token: wf.token, auditors: wf.auditors, account: kp.publicKey(), signer: keypairSigner(kp), keys: newAccountKeys(wf.token, BigInt("0x" + wf.root)), to, amount: BigInt(amount) });
    if (r.mergeTx) console.log(`merge: ${tx(r.mergeTx)}`);
    console.log(`private send: ${tx(r.sendTx)} (the amount is hidden; the two addresses and the time are public)`);
  } finally {
    await destroyProvers(provers);
  }
  return 0;
}

/**
 * payday fund <vault> <period> --from <chain name or domain> --evm-key <file> [--standard] [--burn <hash>]:
 * burns USDC on an EVM testnet with Circle's forwarder hook naming the vault,
 * waits for the attestation, delivers on Stellar and funds the committed run.
 * The employer must have run commit_funding for the period (the app does).
 */
export async function fundCommand(argv: string[]): Promise<number> {
  const [vault, p] = argv;
  const from = flag(argv, "from");
  const keyPath = flag(argv, "evm-key");
  if (!vault || !p || !from || !keyPath) throw new Error("usage: payday fund <vault> <period> --from <chain> --evm-key <file with { key }, mode 600> [--standard] [--burn <hash of a transfer already sent>]");
  const rpc = await new Rpc(process.env.RPC_URL ?? "https://soroban-testnet.stellar.org").init();
  await fundFromEvm(rpc, vault, Number(p), from, keyPath, { standard: argv.includes("--standard"), burn: flag(argv, "burn"), log: console.log });
  return 0;
}

export interface EvmFunding {
  burnTx: string;
  burnLink: string;
  mintTx: string;
  fundTx: string;
}

/** Burns on the EVM testnet (or goes on with `opts.burn`, sent before), waits for Circle's attestation, delivers on Stellar and funds the committed run. */
export async function fundFromEvm(rpc: Rpc, vault: string, period: number, from: string, keyPath: string, opts: { standard?: boolean; burn?: string; log?: (s: string) => void } = {}): Promise<EvmFunding> {
  const log = opts.log ?? (() => undefined);
  const chain = FUNDING_CHAINS.find((c) => c.name.toLowerCase() === from.toLowerCase() || String(c.domain) === from);
  if (!chain) throw new Error(`unknown route ${from}; run payday routes`);
  const fast = !opts.standard && chain.fast;
  const vc = new VaultClient(rpc, vault);
  const cm = await vc.commitment(period);
  if (!cm) throw new Error(`no funding commitment for ${period}: the employer commits the total first`);
  const v = await import("@payday/core/evm");
  const account = v.privateKeyToAccount(readSecretFile<{ key: `0x${string}` }>(keyPath).key);
  const ch = v.defineChain({ id: chain.chainId, name: chain.name, nativeCurrency: { name: "native", symbol: "N", decimals: 18 }, rpcUrls: { default: { http: [chain.rpc] } } });
  const pub = v.createPublicClient({ chain: ch, transport: v.http(chain.rpc) });
  let burn = opts.burn as `0x${string}` | undefined;
  if (!burn) {
    const bps = fast ? await fetchFeeBps(chain.domain, true) : 0;
    const plan = planBurn(chain, vault, cm.total, bps, fast);
    log(`${chain.name} → Stellar, ${fast ? "fast" : "standard"}: send ${plan.amount} (6 decimals), fee ${plan.fee}, maxFee ${plan.maxFee}`);
    const wallet = v.createWalletClient({ account, chain: ch, transport: v.http(chain.rpc) });
    const appr = await wallet.writeContract({ address: chain.usdc, abi: v.erc20Abi, functionName: "approve", args: [CCTP.tokenMessenger, plan.amount] });
    if ((await pub.waitForTransactionReceipt({ hash: appr })).status !== "success") throw new Error(`the approval was reverted on ${chain.name}: nothing was sent`);
    burn = await wallet.writeContract({ address: CCTP.tokenMessenger, abi: DEPOSIT_FOR_BURN_WITH_HOOK_ABI, functionName: "depositForBurnWithHook", args: [plan.amount, CCTP.stellarDomain, plan.mintRecipient, chain.usdc, plan.destinationCaller, plan.maxFee, fast ? 1000 : 2000, v.toHex(plan.hookData)] });
  }
  const receipt = await pub.waitForTransactionReceipt({ hash: burn });
  if (receipt.status !== "success") throw new Error(`the transfer was reverted on ${chain.name}: nothing was sent`);
  if (opts.burn && !receipt.logs.some((l) => v.isOurBurn(l, { usdc: chain.usdc, account: account.address, vault }))) throw new Error(`${burn} is not a transfer from this account to this vault`);
  const burnLink = `${chain.explorer}/tx/${burn}`;
  log(`burn: ${burnLink}`);
  const a = await waitForAttestation(chain, burn, fast).catch((e) => {
    if (e instanceof StillOnItsWay) throw new Error(`${e.message}. It is not lost. To go on later without sending again, add --burn ${burn} to the same command`);
    throw e;
  });
  const fee = await feeAccount(rpc);
  const mint = new Contract(CCTP.forwarder).call("mint_and_forward", xdr.ScVal.scvBytes(Buffer.from(a.message.slice(2), "hex")), xdr.ScVal.scvBytes(Buffer.from(a.attestation.slice(2), "hex")));
  const mintTx = await rpc.send(fee, mint, "mint_and_forward").then((m) => m.hash, (e) => {
    // Delivered already (by anyone).
    if (alreadyDelivered(e)) return "";
    throw e;
  });
  log(mintTx ? `delivered to the vault: ${tx(mintTx)}` : "delivered to the vault before");
  const f = await rpc.send(fee, vc.fundFromBalanceOp(period), "fund_from_balance");
  log(`run funded from the vault's balance: ${tx(f.hash)}`);
  return { burnTx: burn, burnLink, mintTx, fundTx: f.hash };
}

/** payday routes: the read-only check of every funding route. */
export async function routesCommand(): Promise<number> {
  const { spawnSync } = await import("node:child_process");
  return spawnSync("pnpm", ["exec", "tsx", "scripts/cctp-routes.ts"], { cwd: ROOT, stdio: "inherit" }).status ?? 1;
}
