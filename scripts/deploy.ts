// Deploys one Private Payday profile to testnet, in this order:
//   verifier, verification keys, renounce verifier roles, auditor registry,
//   worker auditor id 0, token, vault code upload, factory, grant auditor
//   `manager` to the factory, revoke the deployer's `manager` role and admin.
// The demo profile first deploys DemoFaucet, its test dollar (not USDC).
// The testnet-circle profile uses Circle testnet USDC instead: the Stellar
// Asset Contract of USDC issued by Circle's testnet issuer, derived from the
// asset and checked against the expected address. It deploys no faucet.
//
// Uses only the committed wasm in deployments/wasm (checked against
// SHA256SUMS), so it needs no Rust toolchain. Writes deployments/<profile>.json.
// The auditor id 0 secret goes to .secrets/<profile>-auditor0.json (mode 600,
// git-ignored) and is never printed.
//
// Usage: pnpm run deploy:testnet [--profile testnet-demo-v02|testnet-circle-v02] [--reclaim-delay 300]
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Address, Asset, Contract, Keypair, Operation, scValToNative, type xdr } from "@stellar/stellar-sdk";
import { CIRCUIT_TYPE, H, pointToBytes, randomScalar, scalarMul, toHex32 } from "stellar-confidential-token-sdk";
import { Rpc, checkFactoryWiring, keypairSigner, sc, type Signer } from "@payday/core";
import { NETWORK, ROOT, VK_SHA256, committedWasm, friendbotFund, link, sha256 } from "./lib/net.ts";

const arg = (name: string, d: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1]! : d;
};

const VKS = join(ROOT, "node_modules/stellar-confidential-token-sdk/circuits/vks");
const VK_CIRCUIT: Record<string, number> = {
  register: CIRCUIT_TYPE.Register,
  withdraw: CIRCUIT_TYPE.Withdraw,
  transfer: CIRCUIT_TYPE.Transfer,
  set_spender: CIRCUIT_TYPE.SetSpender,
  spender_transfer: CIRCUIT_TYPE.SpenderTransfer,
  clawback: CIRCUIT_TYPE.Clawback,
};

function loadVk(name: string): Buffer {
  const b = readFileSync(join(VKS, `${name}.vk.bin`));
  if (sha256(b) !== VK_SHA256[name]) throw new Error(`${name}.vk.bin does not match the pinned OpenZeppelin v0.8.0 key`);
  return b;
}

// Circle's testnet USDC issuer, from https://developers.circle.com/stablecoins/usdc-contract-addresses
export const CIRCLE_USDC = {
  code: "USDC",
  issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  contract: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
};

export async function deploy(profile = "testnet-demo-v02", reclaimDelay?: bigint): Promise<void> {
  const PROFILES = ["testnet-demo-v02", "testnet-circle-v02", "testnet-v02-test"];
  if (!PROFILES.includes(profile)) throw new Error(`unknown profile ${profile}; this script deploys ${PROFILES.join(", ")} (the v0.1.0 profiles stay as they are)`);
  const circle = profile.includes("circle");
  const delay = reclaimDelay ?? 300n;
  const r = await new Rpc(NETWORK.rpc).init();
  console.log(`deploying ${profile} to ${NETWORK.rpc} (protocol ${r.protocol})`);
  let usdc: { code: string; issuer: string; symbol: string; decimals: number } | undefined;
  if (circle) {
    const derived = new Asset(CIRCLE_USDC.code, CIRCLE_USDC.issuer).contractId(r.passphrase);
    if (derived !== CIRCLE_USDC.contract) throw new Error(`USDC contract derived from the asset is ${derived}, not the expected ${CIRCLE_USDC.contract}: stopping`);
    if ((await r.contractWasmHash(derived)) !== null) throw new Error(`${derived} is a wasm contract, not a Stellar Asset Contract`);
    usdc = { code: CIRCLE_USDC.code, issuer: CIRCLE_USDC.issuer, symbol: String(await r.view(derived, "symbol")), decimals: Number(await r.view(derived, "decimals")) };
    console.log(`underlying: ${derived} = ${usdc.code}:${usdc.issuer}, symbol ${usdc.symbol}, ${usdc.decimals} decimals`);
  }
  const vks = Object.fromEntries(Object.keys(VK_SHA256).map((n) => [n, loadVk(n)]));
  const names = ["payday_vault", "payday_factory", "confidential_usdc", ...(circle ? [] : ["demo_faucet"]), "confidential_verifier_example", "confidential_auditor_example"];
  const wasm = Object.fromEntries(names.map((n) => [n, committedWasm(n)]));

  const deployer = Keypair.random();
  await friendbotFund(deployer.publicKey());
  const D = deployer.publicKey();
  const S: Signer = keypairSigner(deployer);
  const txs: Record<string, string> = {};
  const note = (label: string, hash: string) => {
    txs[label] = link(hash);
    console.log(`  ${label}: ${link(hash)}`);
  };
  const call = (contract: string, fn: string, args: xdr.ScVal[], label = fn) => r.send(S, new Contract(contract).call(fn, ...args), label);
  const upload = async (name: string) => {
    const t = await r.send(S, Operation.uploadContractWasm({ wasm: wasm[name]!.bytes }), `upload ${name}`);
    const h = Buffer.from(scValToNative(t.returnValue!) as Uint8Array);
    if (h.toString("hex") !== wasm[name]!.hash) throw new Error(`uploaded ${name} hash differs from the committed file`);
    return h;
  };
  const create = async (hash: Buffer, args: xdr.ScVal[], label: string) => {
    const t = await r.send(
      S,
      Operation.createCustomContract({ address: new Address(D), wasmHash: hash, constructorArgs: args, salt: Buffer.from(Keypair.random().rawPublicKey()) }),
      `create ${label}`,
    );
    note(`create ${label}`, t.hash);
    return Address.fromScVal(t.returnValue!).toString();
  };
  const manager = sc.sym("manager");

  // 0. Test dollar: Payday Test Dollar (PTD), capped self-service mint.
  const faucet = circle ? CIRCLE_USDC.contract : await create(await upload("demo_faucet"), [sc.i128(100_000_0000000n), sc.i128(1_000_000_0000000n)], "test dollar (DemoFaucet)");

  // 1–3. Verifier, keys, then renounce.
  const verifier = await create(await upload("confidential_verifier_example"), [sc.addr(D), sc.addr(D)], "verifier");
  for (const [name, vk] of Object.entries(vks)) {
    note(`register vk ${name}`, (await call(verifier, "register_verification_key", [sc.u32(VK_CIRCUIT[name]!), sc.bytes(vk), sc.addr(D)], `vk ${name}`)).hash);
  }
  note("verifier: revoke deployer manager", (await call(verifier, "revoke_role", [sc.addr(D), manager, sc.addr(D)])).hash);
  note("verifier: renounce admin", (await call(verifier, "renounce_admin", [])).hash);

  // 4–5. Auditor registry and the default worker auditor (id 0).
  const auditors = await create(await upload("confidential_auditor_example"), [sc.addr(D), sc.addr(D)], "auditor registry");
  const k0 = randomScalar();
  const k0Point = scalarMul(k0, H);
  note("register auditor id 0", (await call(auditors, "register_key", [sc.u32(0), sc.bytes(pointToBytes(k0Point)), sc.addr(D)])).hash);

  // 6. Token.
  const token = await create(await upload("confidential_usdc"), [sc.addr(faucet), sc.addr(verifier), sc.addr(auditors)], "confidential token");

  // 7–8. Vault code and factory.
  const vaultHash = await upload("payday_vault");
  const factory = await create(
    await upload("payday_factory"),
    [sc.addr(token), sc.addr(faucet), sc.addr(auditors), sc.bytes(vaultHash), sc.u64(delay), sc.addr(verifier)],
    "factory",
  );

  // 8b. The factory gives every vault a verifier, registry and token address
  // field for checking plans; they must be the token's own. Checked before the
  // factory gets the registry role, so no company can exist with a mismatch.
  const wiring = await checkFactoryWiring(r, factory, token);
  if (wiring.length) throw new Error(`STOP: the factory does not match the token, no company can be created:\n  ${wiring.join("\n  ")}`);
  console.log("factory checks match the token's stored verifier, auditor registry and address field");

  // 9. Hand the auditor registry to the factory, then step away.
  note("auditors: grant manager to factory", (await call(auditors, "grant_role", [sc.addr(factory), manager, sc.addr(D)])).hash);
  note("auditors: revoke deployer manager", (await call(auditors, "revoke_role", [sc.addr(D), manager, sc.addr(D)])).hash);
  note("auditors: renounce admin", (await call(auditors, "renounce_admin", [])).hash);

  const roles = {
    verifier_admin: await r.view(verifier, "get_admin"),
    verifier_deployer_manager: await r.view(verifier, "has_role", [sc.addr(D), manager]),
    verifier_manager_count: await r.view(verifier, "get_role_member_count", [manager]),
    auditors_admin: await r.view(auditors, "get_admin"),
    auditors_deployer_manager: await r.view(auditors, "has_role", [sc.addr(D), manager]),
    auditors_factory_manager: (await r.view(auditors, "has_role", [sc.addr(factory), manager])) != null,
    auditors_manager_count: await r.view(auditors, "get_role_member_count", [manager]),
  };
  const ok =
    roles.verifier_admin == null && roles.verifier_deployer_manager == null && roles.verifier_manager_count === 0 &&
    roles.auditors_admin == null && roles.auditors_deployer_manager == null && roles.auditors_factory_manager && roles.auditors_manager_count === 1;
  console.log(`roles: ${JSON.stringify(roles)}`);
  if (!ok) throw new Error("role end state is wrong");

  const deployment = {
    profile,
    network: { name: "testnet", rpc: NETWORK.rpc, passphrase: r.passphrase, protocol: r.protocol },
    deployed_at: new Date().toISOString(),
    deployer: D,
    reclaim_delay_secs: Number(delay),
    contracts: {
      underlying: faucet,
      underlying_kind: circle
        ? "Circle testnet USDC (USDC issued by GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5), through its Stellar Asset Contract"
        : "Payday Test Dollar (PTD): a test dollar for the demo, not USDC",
      verifier,
      auditors,
      token,
      factory,
    },
    wasm_hashes: Object.fromEntries(Object.entries(wasm).map(([n, w]) => [n, w.hash])),
    verification_keys_sha256: VK_SHA256,
    verification_keys_source: "OpenZeppelin/stellar-contracts v0.8.0 ddc327eb92d63709436da3a8455f641c2d5476c5",
    auditor0_public_key: Buffer.from(pointToBytes(k0Point)).toString("hex"),
    ...(usdc ? { underlying_asset: usdc } : {}),
    roles,
    transactions: txs,
  };
  writeFileSync(join(ROOT, `deployments/${profile}.json`), JSON.stringify(deployment, null, 2) + "\n");
  mkdirSync(join(ROOT, ".secrets"), { recursive: true });
  const secretPath = join(ROOT, `.secrets/${profile}-auditor0.json`);
  writeFileSync(
    secretPath,
    JSON.stringify({ auditor_id: 0, secret: toHex32(k0), note: "Default worker auditor key. Reads every payment workers receive in this deployment." }) + "\n",
    { mode: 0o600 },
  );
  chmodSync(secretPath, 0o600);
  console.log(`wrote deployments/${profile}.json and ${secretPath} (mode 600)`);
}

if (process.argv[1]?.endsWith("deploy.ts")) {
  await deploy(arg("profile", "testnet-demo-v02"), process.argv.includes("--reclaim-delay") ? BigInt(arg("reclaim-delay", "300")) : undefined);
}
