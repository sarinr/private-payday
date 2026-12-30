// Connecting, coming back and switching account, with the test-only wallet build.
import { Keypair } from "@stellar/stellar-sdk";
import { expect, test } from "../fixtures.ts";
import { WALLET, changeWallet, fundIfAsked, keyMessages, shortAddress, walletPage } from "../wallet.ts";

test("connect: no key message by itself; the wallet is shown at once after a reload; locked and disconnect", async ({ browser }) => {
  const { ctx, page, address } = await walletPage(browser);
  await page.goto(WALLET);
  await page.getByTestId("connect").click();
  await expect(page.getByTestId("wallet-menu")).toContainText(shortAddress(address));
  await page.reload();
  await expect(page.getByTestId("wallet-menu")).toBeVisible({ timeout: 5_000 });
  await expect(page.getByTestId("connect")).toHaveCount(0);
  expect(await keyMessages(page)).toBe(0);
  await changeWallet(page, { locked: true });
  await page.reload();
  await expect(page.getByTestId("wallet-status")).toContainText("is locked. Unlock it, then check again.");
  await page.getByTestId("wallet-menu").click();
  await page.getByTestId("wallet-menu-disconnect").click();
  await expect(page.getByTestId("connect")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("connect")).toBeVisible();
  await ctx.close();
});

test("switching account: the page says so, and nothing of the old account stays", async ({ browser }) => {
  const { ctx, page } = await walletPage(browser, { live: true });
  await page.goto(`${WALLET}/employer`);
  await page.getByTestId("guest-connect").click();
  await page.getByTestId("create-start").click();
  await fundIfAsked(page, "currency-go");
  await page.getByText("Test dollars from this demo's faucet").click();
  await page.getByTestId("currency-go").click();
  await expect(page.getByTestId("create-keys")).toBeVisible();
  const next = Keypair.random();
  await changeWallet(page, { secret: next.secret() });
  await expect(page.getByTestId("wallet-status")).toHaveAttribute("data-status", "other", { timeout: 10_000 });
  await page.getByTestId("wallet-use-this").click();
  await expect(page.getByTestId("wallet-status")).toHaveCount(0);
  await expect(page.getByTestId("wallet-menu")).toContainText(shortAddress(next.publicKey()));
  await expect(page.getByTestId("create-keys")).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("payday.wbook")))).toEqual([]);
  await ctx.close();
});
