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
  await expect(page.getByTestId("choose-role")).toBeVisible();
  await changeWallet(page, { locked: true });
  await page.reload();
  await expect(page.getByTestId("wallet-status")).toHaveText(/is locked, or it is on an account that hasn't been connected to this site\./);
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

test("the wallet moves to an account that has not approved this site: said without a refresh, then connected", async ({ browser }) => {
  const a = Keypair.random();
  const b = Keypair.random();
  const { ctx, page } = await walletPage(browser, { live: true, secret: a.secret(), approved: [a.publicKey()] });
  await page.goto(`${WALLET}/employer`);
  await page.getByTestId("guest-connect").click();
  await expect(page.getByTestId("create-start")).toBeVisible({ timeout: 90_000 });
  await changeWallet(page, { secret: b.secret() });
  const status = page.getByTestId("wallet-status");
  await expect(status).toHaveAttribute("data-status", "noaccess", { timeout: 10_000 });
  await expect(status).toContainText("is locked, or it is on an account that hasn't been connected to this site.");
  await expect(page.getByTestId("away")).toBeVisible();
  await expect(page.getByTestId("create-start")).toHaveCount(0);
  await changeWallet(page, { secret: a.secret() });
  await expect(status).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByTestId("create-start")).toBeVisible();
  await changeWallet(page, { secret: b.secret(), approved: [a.publicKey(), b.publicKey()] });
  await expect(status).toHaveAttribute("data-status", "other", { timeout: 10_000 });
  await changeWallet(page, { approved: [a.publicKey()] });
  await expect(status).toHaveAttribute("data-status", "noaccess", { timeout: 10_000 });
  // The page loads again for the new account; the wallet remembers that it approved this site.
  await page.evaluate((x) => sessionStorage.setItem("test.wallet.override", JSON.stringify(x)), { secret: b.secret(), approved: [a.publicKey(), b.publicKey()] });
  await page.getByTestId("wallet-connect-this").click();
  await expect(page.getByTestId("wallet-menu")).toContainText(shortAddress(b.publicKey()));
  await expect(status).toHaveCount(0);
  await expect(page.getByTestId("create-start")).toBeVisible({ timeout: 90_000 });
  await ctx.close();
});

test("a company search that fails runs once, and again only on Try again", async ({ browser }) => {
  const { ctx, page } = await walletPage(browser);
  await page.goto(`${WALLET}/employer`);
  await page.getByTestId("guest-connect").click();
  await page.getByTestId("create-start").click();
  await fundIfAsked(page, "currency-go");
  await page.getByText("Test dollars from this demo's faucet").click();
  await page.getByTestId("currency-go").click();
  await expect(page.getByTestId("create-keys")).toBeVisible();
  let asked = 0;
  await page.route("https://soroban-testnet.stellar.org/**", (r) => {
    asked++;
    return r.fulfill({ status: 400, headers: { "access-control-allow-origin": "*" }, body: "no" });
  });
  await page.getByTestId("create-keys").click();
  const failed = page.getByTestId("company-search-failed");
  await expect(failed.getByTestId("error")).toBeVisible();
  const once = asked;
  expect(once).toBeGreaterThan(0);
  await page.waitForTimeout(4_000);
  expect(asked).toBe(once);
  await expect(failed.getByTestId("error")).toBeVisible();
  await failed.getByTestId("try-again").click();
  await expect.poll(() => asked).toBe(2 * once);
  await expect(failed.getByTestId("error")).toBeVisible();
  // The message closed: the search still waits for the person.
  await failed.getByTestId("close-error").click();
  await page.waitForTimeout(2_000);
  expect(asked).toBe(2 * once);
  await page.unroute("https://soroban-testnet.stellar.org/**");
  await page.getByTestId("company-search-again").click();
  await expect(page.getByTestId("company-name")).toBeVisible();
  await ctx.close();
});
