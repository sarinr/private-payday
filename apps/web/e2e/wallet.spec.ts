// Wallet flows with the test-only wallet (vite --mode wallet-test, served on
// WALLET_BASE_URL). It has the same interface as the real one and is never in
// the production build (scripts/check-bundle.mjs). Covers: a wallet that
// cannot sign messages, a rejected signature, the wrong network, an account
// change mid-flow, and employer and worker in two browser contexts joined by
// an invite link.
import { Keypair } from "@stellar/stellar-sdk";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const BASE = process.env.WALLET_BASE_URL;
const TESTNET = "Test SDF Network ; September 2015";

async function withWallet(ctx: BrowserContext, cfg: { secret: string; network?: string; signsMessages?: boolean; rejectNext?: number }) {
  await ctx.addInitScript((c) => {
    (window as unknown as { __testWallet: unknown }).__testWallet = c;
  }, { network: TESTNET, signsMessages: true, ...cfg });
}

async function connect(page: Page, task: "pay" | "paid" = "pay") {
  await page.goto(`${BASE}/payroll`);
  await page.getByTestId(task === "pay" ? "task-pay" : "task-paid").click();
  await page.getByTestId("acct-wallet").click();
  await page.getByTestId("start-go").click();
  await page.getByTestId("wallet-test").click();
}

/** Waits for the friendbot offer or the next screen; funds if offered. */
async function fundIfAsked(page: Page, next = "currency-go") {
  const gate = page.getByTestId("fund-gate");
  await expect(gate.or(page.getByTestId(next))).toBeVisible({ timeout: 60_000 });
  if (await gate.isVisible()) {
    await page.getByTestId("friendbot").click();
    await expect(gate).toHaveCount(0, { timeout: 90_000 });
  }
}

test.describe("wallet", () => {
  test.skip(!BASE, "set WALLET_BASE_URL to a wallet-test build");
  test.describe.configure({ mode: "serial" });

  test("a wallet that cannot sign messages is told before it starts", async ({ browser }) => {
    const ctx = await browser.newContext();
    await withWallet(ctx, { secret: Keypair.random().secret(), signsMessages: false });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/payroll`);
    await page.getByTestId("acct-wallet").click();
    await page.getByTestId("start-go").click();
    await expect(page.getByText("Cannot sign messages, so it cannot create private payday keys.")).toBeVisible();
    await ctx.close();
  });

  test("the wrong network is refused at connect", async ({ browser }) => {
    const ctx = await browser.newContext();
    await withWallet(ctx, { secret: Keypair.random().secret(), network: "Public Global Stellar Network ; September 2015" });
    const page = await ctx.newPage();
    await connect(page);
    await expect(page.getByTestId("wallet-error")).toContainText("not on Stellar testnet");
    await ctx.close();
  });

  test("a rejected signature sends nothing and can be tried again; an account change stops the flow", async ({ browser }) => {
    test.setTimeout(300_000);
    const ctx = await browser.newContext();
    await withWallet(ctx, { secret: Keypair.random().secret(), rejectNext: 1 });
    const page = await ctx.newPage();
    await connect(page);
    await fundIfAsked(page);
    await page.getByTestId("currency-go").click();
    await page.getByTestId("create-keys").click();
    await expect(page.getByTestId("error")).toContainText("You declined in your wallet. Nothing was sent.", { timeout: 30_000 });
    await page.getByTestId("create-keys").click();
    await expect(page.getByTestId("company-name")).toBeVisible({ timeout: 60_000 });
    // The wallet switches account before the next signature.
    await page.evaluate((s) => window.__testWalletChange?.({ secret: s }), Keypair.random().secret());
    await page.getByTestId("company-name").fill("Switch Co");
    await page.getByTestId("create-company").click();
    await expect(page.getByTestId("error")).toContainText("switched to another account", { timeout: 120_000 });
    await ctx.close();
  });

  test("employer and worker in two browsers, through an invite link", async ({ browser }) => {
    test.setTimeout(900_000);
    const emp = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
    await withWallet(emp, { secret: Keypair.random().secret() });
    const ep = await emp.newPage();
    await connect(ep);
    await fundIfAsked(ep);
    await ep.getByTestId("currency-go").click();
    await ep.getByTestId("create-keys").click();
    await expect(ep.getByTestId("company-name")).toBeVisible({ timeout: 60_000 });
    await ep.getByTestId("company-name").fill("Invite Co");
    await ep.getByTestId("create-company").click();
    await expect(ep.getByTestId("team")).toBeVisible({ timeout: 300_000 });
    await ep.getByTestId("invite-name").fill("Ben");
    await ep.getByTestId("invite-add").click();
    await ep.getByTestId("copy-invite").click();
    const link = await ep.evaluate(() => navigator.clipboard.readText());
    expect(link).toMatch(/\/join#v=C[A-Z0-9]{55}&i=[0-9a-f]{64}$/);
    expect(link).not.toMatch(/Ben|salary|S[A-Z0-9]{55}/);

    const wk = await browser.newContext();
    await withWallet(wk, { secret: Keypair.random().secret() });
    const wp = await wk.newPage();
    await wp.goto(link.replace(/^https?:\/\/[^/]+/, BASE!));
    await expect(wp.getByText("Invite Co invited you to its payroll")).toBeVisible({ timeout: 60_000 });
    if (process.env.SHOTS_DIR) await wp.screenshot({ path: `${process.env.SHOTS_DIR}/join-${test.info().project.name}.png`, fullPage: true });
    await wp.getByTestId("join-wallet").click();
    await wp.getByTestId("wallet-test").click();
    await expect(wp.getByTestId("join-waiting").or(wp.getByTestId("error"))).toBeVisible({ timeout: 300_000 });
    if (await wp.getByTestId("error").isVisible()) throw new Error(`join failed: ${await wp.getByTestId("error").locator("pre").textContent()}`);

    await expect(ep.getByTestId("join-confirm")).toBeVisible({ timeout: 120_000 });
    await ep.getByTestId("confirm-join").click();
    await ep.getByTestId("salary-0").fill("2500.00");
    await ep.getByTestId("send-offers").click();

    await expect(wp.getByTestId("offer")).toBeVisible({ timeout: 180_000 });
    await expect(wp.getByTestId("salary")).toHaveText("2,500.00");
    if (process.env.SHOTS_DIR) await wp.screenshot({ path: `${process.env.SHOTS_DIR}/offer-wallet-${test.info().project.name}.png`, fullPage: true });
    await wp.getByTestId("sign-offer").click();
    await expect(wp.getByTestId("my-pay")).toBeVisible({ timeout: 180_000 });
    await expect(ep.getByTestId("money")).toBeVisible({ timeout: 120_000 });
    await emp.close();
    await wk.close();
  });
});
