// The employer for the Circle testnet USDC run. Creates a testnet account
// (friendbot gives XLM for fees), adds a trustline to Circle testnet USDC and
// stores the secret key in .secrets/testnet-circle-employer.json (mode 600,
// git-ignored). Prints only the public address and its USDC balance.
// Run again to see the balance once the account is funded.
//
// Funding is manual: open https://faucet.circle.com, choose Stellar testnet,
// paste the address and pass the captcha. The faucet sends 20 USDC per request.
// A testnet reset deletes the account, so this step must then be done again.
// Usage: pnpm exec tsx scripts/circle-employer.ts [--v02]
// --v02: the employer of the 0.2 Circle runs (.secrets/testnet-circle-v02-employer.json).
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { CIRCLE_USDC } from "./deploy.ts";
import { ROOT, friendbotFund } from "./lib/net.ts";

const HORIZON = process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const V02 = process.argv.includes("--v02") || process.env.CIRCLE_PROFILE === "v02";
export const EMPLOYER_FILE = join(ROOT, V02 ? ".secrets/testnet-circle-v02-employer.json" : ".secrets/testnet-circle-employer.json");
const USDC = new Asset(CIRCLE_USDC.code, CIRCLE_USDC.issuer);

export function loadEmployer(): Keypair {
  if (!existsSync(EMPLOYER_FILE)) throw new Error("no Circle run employer yet: run pnpm exec tsx scripts/circle-employer.ts first");
  return Keypair.fromSecret(JSON.parse(readFileSync(EMPLOYER_FILE, "utf8")).secret);
}

/** Adds a trustline to Circle testnet USDC if the account has none. Returns the tx hash, or null if it existed. */
export async function ensureUsdcTrustline(kp: Keypair): Promise<string | null> {
  const h = new Horizon.Server(HORIZON);
  const acc = await h.loadAccount(kp.publicKey());
  if (acc.balances.some((b) => "asset_code" in b && b.asset_code === USDC.code && b.asset_issuer === USDC.issuer)) return null;
  const tx = new TransactionBuilder(acc, { fee: BASE_FEE, networkPassphrase: "Test SDF Network ; September 2015" })
    .addOperation(Operation.changeTrust({ asset: USDC }))
    .setTimeout(60)
    .build();
  tx.sign(kp);
  return (await h.submitTransaction(tx)).hash;
}

export async function usdcBalance(address: string): Promise<string | null> {
  const acc = await new Horizon.Server(HORIZON).loadAccount(address);
  const b = acc.balances.find((x) => "asset_code" in x && x.asset_code === USDC.code && x.asset_issuer === USDC.issuer);
  return b ? b.balance : null;
}

if (process.argv[1]?.endsWith("circle-employer.ts")) {
  let kp: Keypair;
  if (existsSync(EMPLOYER_FILE)) {
    kp = loadEmployer();
  } else {
    kp = Keypair.random();
    mkdirSync(join(ROOT, ".secrets"), { recursive: true });
    writeFileSync(EMPLOYER_FILE, JSON.stringify({ secret: kp.secret(), note: `Employer of the ${V02 ? "0.2 " : ""}Circle testnet USDC runs. Testnet only.` }) + "\n", { mode: 0o600 });
    chmodSync(EMPLOYER_FILE, 0o600);
    await friendbotFund(kp.publicKey());
  }
  const t = await ensureUsdcTrustline(kp);
  if (t) console.log(`USDC trustline: https://stellar.expert/explorer/testnet/tx/${t}`);
  console.log(`employer: ${kp.publicKey()}`);
  console.log(`USDC balance: ${await usdcBalance(kp.publicKey())}`);
}
