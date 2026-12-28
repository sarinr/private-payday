// A wallet that signs with another account than the connected one, as the Kit's wallets can:
// the page sends nothing and makes no keys. Needs a wallet-test build (WALLET_BASE_URL).
import { Keypair } from "@stellar/stellar-sdk";
import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const BASE = process.env.WALLET_BASE_URL;
const TESTNET = "Test SDF Network ; September 2015";
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

async function employer(browser: Browser, live = false) {
  const ctx = await browser.newContext();
  const secret = Keypair.random().secret();
  await ctx.addInitScript((c) => ((window as unknown as { __testWallet: unknown }).__testWallet = c), { secret, network: TESTNET, signsMessages: true, live });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/payroll`);
  await page.getByTestId("task-pay").click();
  await page.getByTestId("acct-wallet").click();
  await page.getByTestId("start-go").click();
  const gate = page.getByTestId("fund-gate");
  await expect(gate.or(page.getByTestId("currency-go"))).toBeVisible({ timeout: 60_000 });
  if (await gate.isVisible()) {
    await page.getByTestId("friendbot").click();
    await expect(gate).toHaveCount(0, { timeout: 90_000 });
  }
  await page.getByText("Test dollars from this demo's faucet").click();
  await page.getByTestId("currency-go").click();
  return { ctx, page, address: Keypair.fromSecret(secret).publicKey() };
}
const switchSilently = (page: Page) => page.evaluate((s) => window.__testWalletChange?.({ secret: s, silent: true }), Keypair.random().secret());

test.describe("wallet signs with another account", () => {
  test.skip(!BASE, "set WALLET_BASE_URL to a wallet-test build");

  test("before the key message: no keys are made and nothing is saved", async ({ browser }) => {
    const { ctx, page, address } = await employer(browser);
    await switchSilently(page);
    await page.getByTestId("create-keys").click();
    await expect(page.getByTestId("error")).toContainText(`Your wallet signed with another account. Switch to ${short(address)} and try again.`, { timeout: 60_000 });
    await expect(page.getByTestId("company-name")).toHaveCount(0);
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("payday.keycheck.")))).toEqual([]);
    await ctx.close();
  });

  test("before a transaction: nothing is sent", async ({ browser }) => {
    test.setTimeout(180_000);
    const { ctx, page, address } = await employer(browser);
    await page.getByTestId("create-keys").click();
    await expect(page.getByTestId("company-name")).toBeVisible({ timeout: 60_000 });
    await switchSilently(page);
    const sends: string[] = [];
    page.on("request", (r) => {
      if (/"method":\s*"sendTransaction"/.test(r.postData() ?? "")) sends.push(r.url());
    });
    await page.getByTestId("company-name").fill("Other Account Co");
    await page.getByTestId("create-company").click();
    const err = page.getByTestId("error");
    await expect(err).toContainText(`Your wallet signed with another account. Switch to ${short(address)} and try again.`, { timeout: 120_000 });
    await expect(err).not.toContainText("did not answer");
    // The wallet signed, and the page did not submit it.
    expect(await page.evaluate(() => window.__testWalletLog ?? [])).toContain("tx:create_company");
    expect(sends).toEqual([]);
    await expect(page.getByTestId("team")).toHaveCount(0);
    await ctx.close();
  });

  test("a wallet that reports its account: the page notices the switch while it is open", async ({ browser }) => {
    const { ctx, page } = await employer(browser, true);
    await switchSilently(page);
    await expect(page.getByTestId("wallet-status")).toHaveAttribute("data-status", "other", { timeout: 10_000 });
    await ctx.close();
  });

  test("use this account: the page moves to the new account and forgets the old one's payroll", async ({ browser }) => {
    const { ctx, page } = await employer(browser, true);
    await page.getByTestId("create-keys").click();
    await expect(page.getByTestId("company-name")).toBeVisible({ timeout: 60_000 });
    const next = Keypair.random();
    await page.evaluate((s) => window.__testWalletChange?.({ secret: s, silent: true }), next.secret());
    await expect(page.getByTestId("wallet-status")).toHaveAttribute("data-status", "other", { timeout: 10_000 });
    await page.getByTestId("wallet-use-this").click();
    await expect(page.getByTestId("wallet-status")).toHaveCount(0);
    await expect(page.getByTestId("wallet-menu")).toHaveText(new RegExp(short(next.publicKey())));
    // The old account's payroll and keys are gone: the new account starts from the beginning.
    expect(await page.evaluate(() => sessionStorage.getItem("payday.book.v2"))).toBeNull();
    await expect(page.getByTestId("company-name")).toHaveCount(0);
    await ctx.close();
  });
});
