// A real cross-chain funding from Base Sepolia into a 0.2 Circle testnet USDC
// vault, with a reload at every point: before the burn (after the approval),
// right after the burn is sent, while Circle confirms, and after the money
// arrived but before it is locked. Afterwards: one burn only, the run funded
// once. The page's EVM wallet is a test-only provider: it signs in this test
// process with a throwaway Base Sepolia key (EVM_KEY_FILE), which never enters
// the page. Runs only with WALLET_BASE_URL (the wallet-test build) and EVM_KEY_FILE.
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { createPublicClient, createWalletClient, defineChain, erc20Abi, http, pad, privateKeyToAccount, toHex, type Hex } from "@payday/core/evm";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const BASE = process.env.WALLET_BASE_URL;
const KEY_FILE = process.env.EVM_KEY_FILE;
const TESTNET = "Test SDF Network ; September 2015";
const RPC = "https://sepolia.base.org";
const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const TOKEN_MESSENGER = "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA";
const baseSepolia = defineChain({ id: 84532, name: "Base Sepolia", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });

test.skip(!BASE || !KEY_FILE, "set WALLET_BASE_URL and EVM_KEY_FILE");

test("fund from Base Sepolia with a reload at every point: one burn, funded once", async ({ browser }, info) => {
  test.skip(info.project.name !== "chrome", "one real transfer, in Chrome");
  test.setTimeout(1_800_000);
  const t0 = Date.now();
  const mark = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);
  const account = privateKeyToAccount((JSON.parse(readFileSync(KEY_FILE!, "utf8")) as { key: Hex }).key);
  const pub = createPublicClient({ chain: baseSepolia, transport: http(RPC, { timeout: 30_000, retryCount: 6 }) });
  const signer = createWalletClient({ account, chain: baseSepolia, transport: http(RPC, { timeout: 30_000, retryCount: 6 }) });
  const usdcBefore = await pub.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [account.address] });
  const startBlock = await pub.getBlockNumber();
  mark(`EVM account ${account.address}: ${Number(usdcBefore) / 1e6} USDC`);

  // What the provider does with the next eth_sendTransaction for the burn: "reload" (never send it), "send-then-reload", or "send".
  let burnMode: "reload" | "send-then-reload" | "send" = "reload";
  const sent: Hex[] = [];

  const emp = await browser.newContext();
  await emp.addInitScript((c) => ((window as unknown as { __testWallet: unknown }).__testWallet = c), { secret: Keypair.random().secret(), network: TESTNET, signsMessages: true });
  const ep = await emp.newPage();
  await ep.exposeBinding("__evm", async ({ page }, method: string, params: unknown[]) => {
    if (method === "eth_requestAccounts" || method === "eth_accounts") return [account.address];
    if (method === "eth_chainId") return toHex(baseSepolia.id);
    if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
    if (method === "eth_sendTransaction") {
      const tx = params[0] as { to: Hex; data: Hex };
      const isBurn = tx.to.toLowerCase() === TOKEN_MESSENGER.toLowerCase();
      if (isBurn && burnMode === "reload") {
        burnMode = "send-then-reload";
        mark("reload before the burn is signed (the approval is on chain)");
        void (page as Page).reload();
        return new Promise(() => undefined);
      }
      const hash = await signer.sendTransaction({ to: tx.to, data: tx.data });
      sent.push(hash);
      if (isBurn && burnMode === "send-then-reload") {
        burnMode = "send";
        mark(`burn sent ${hash}; reload at once`);
        void (page as Page).reload();
      }
      return hash;
    }
    return pub.request({ method: method as never, params: params as never });
  });
  await ep.addInitScript(() => {
    (window as unknown as { ethereum: unknown }).ethereum = {
      request: ({ method, params }: { method: string; params?: unknown[] }) => (window as unknown as { __evm(m: string, p: unknown[]): Promise<unknown> }).__evm(method, params ?? []),
      on() {},
      removeListener() {},
    };
  });

  // A Circle testnet USDC payroll with one worker (a temporary account from an invite link), salary 1.00.
  await ep.goto(`${BASE}/payroll`);
  await ep.getByTestId("acct-wallet").click();
  await ep.getByTestId("start-go").click();
  const gate = ep.getByTestId("fund-gate");
  await expect(gate.or(ep.getByTestId("currency-go"))).toBeVisible({ timeout: 60_000 });
  if (await gate.isVisible()) await ep.getByTestId("friendbot").click();
  await ep.getByTestId("currency-go").click();
  await ep.getByTestId("create-keys").click();
  await ep.getByTestId("company-name").fill("Bridge Co");
  await ep.getByTestId("create-company").click();
  await expect(ep.getByTestId("team")).toBeVisible({ timeout: 300_000 });
  await ep.getByTestId("invite-name").fill("Ann");
  await ep.getByTestId("invite-add").click();
  const link = await ep.evaluate(() => {
    const b = JSON.parse(sessionStorage.getItem("payday.book.v2") ?? "{}") as { company: { vault: string }; team: { invite: string }[] };
    return `/join#v=${b.company.vault}&i=${b.team[0]!.invite}`;
  });
  const wk = await browser.newContext();
  const wp = await wk.newPage();
  await wp.goto(`${BASE}${link}`);
  await wp.getByTestId("join-temp").click();
  await expect(ep.getByTestId("confirm-join")).toBeVisible({ timeout: 300_000 });
  await ep.getByTestId("confirm-join").click();
  await ep.getByTestId("salary-0").fill("1.00");
  await ep.getByTestId("send-offers").click();
  await expect(wp.getByTestId("sign-offer")).toBeVisible({ timeout: 180_000 });
  await wp.getByTestId("sign-offer").click();
  await expect(ep.getByTestId("money")).toBeVisible({ timeout: 180_000 });
  mark("money step");

  // Fund from Base Sepolia (fast). The provider reloads the page instead of signing the burn.
  await ep.getByTestId("pay-from").selectOption({ label: "Base Sepolia" });
  await expect(ep.getByTestId("pay-evm")).toBeEnabled({ timeout: 60_000 });
  await ep.getByTestId("pay-evm").click();
  // After the reload: the page sees no burn was sent and says so; the person sends it.
  await expect(ep.getByTestId("error")).toContainText("was not sent before the page reloaded", { timeout: 300_000 });
  mark("after reload 1: no burn was sent");
  // After a reload the keys are not in memory: one key message, then send.
  await ep.getByTestId("unlock").click();
  await ep.getByTestId("pay-from").selectOption({ label: "Base Sepolia" });
  await expect(ep.getByTestId("pay-evm")).toBeEnabled({ timeout: 60_000 });
  await ep.getByTestId("pay-evm").click();
  // The provider sends the burn and reloads at once; the page finds the burn and goes on.
  await expect(ep.getByTestId("step")).toContainText(/Circle|Delivering|Locking|Checking Base Sepolia/, { timeout: 300_000 });
  mark("after reload 2: continuing from the burn");
  // Reload while Circle confirms (or delivery has started).
  await ep.reload();
  mark("reload 3: while Circle confirms");
  await expect(ep.getByTestId("step")).toContainText(/Locking the money that arrived|Waiting for the money/, { timeout: 600_000 });
  // Reload after the money arrived, before it is locked.
  await ep.reload();
  mark("reload 4: after arrival, before locking");
  await expect(ep.getByTestId("payday")).toBeVisible({ timeout: 300_000 });
  mark("funded");

  // One burn only, and the run funded once.
  const burns: Hex[] = [];
  const latest = await pub.getBlockNumber();
  for (let from = startBlock; from <= latest; from += 200n) {
    const logs = (await pub.request({ method: "eth_getLogs", params: [{ address: TOKEN_MESSENGER, fromBlock: toHex(from), toBlock: toHex(from + 199n > latest ? latest : from + 199n), topics: [null, null, pad(account.address.toLowerCase() as Hex)] }] } as never)) as { transactionHash: Hex }[];
    for (const l of logs) burns.push(l.transactionHash);
  }
  const usdcAfter = await pub.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [account.address] });
  mark(`burns from this account since the start: ${[...new Set(burns)].join(", ")}`);
  mark(`EVM USDC ${Number(usdcBefore) / 1e6} -> ${Number(usdcAfter) / 1e6}; transactions sent: ${sent.join(", ")}`);
  const book = await ep.evaluate(() => JSON.parse(sessionStorage.getItem("payday.book.v2") ?? "{}") as { company: { vault: string }; funding?: { burnTx?: string; mintTx?: string } });
  mark(`vault ${book.company.vault}; burn ${book.funding?.burnTx}; Stellar delivery ${book.funding?.mintTx ?? "(by the page, see Activity)"}`);
  expect(new Set(burns).size).toBe(1);
  expect(usdcBefore - usdcAfter).toBeLessThan(1_010_000n);
  await emp.close();
  await wk.close();
});
