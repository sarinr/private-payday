// Helpers for tests with the test-only wallet build, which has the real wallet's interface and is never
// in the production build.
import { Keypair } from "@stellar/stellar-sdk";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { expect } from "./fixtures.ts";

/** The wallet-test build (playwright.config.ts serves it), or a deployment of it. */
export const WALLET = process.env.WALLET_BASE_URL ?? "http://localhost:4174";
const TESTNET = "Test SDF Network ; September 2015";

export interface TestWallet {
  secret: string;
  network?: string;
  signsMessages?: boolean;
  rejectNext?: number;
  locked?: boolean;
  live?: boolean;
  /** Accounts that approved this site; without it, all did. */
  approved?: string[];
}

/** Gives a context the test wallet. What a test changes with `changeWallet` survives a reload. */
export async function withWallet(ctx: BrowserContext, cfg: TestWallet) {
  await ctx.addInitScript((c) => {
    const kept = sessionStorage.getItem("test.wallet.override");
    (window as unknown as { __testWallet: unknown }).__testWallet = kept ? { ...c, ...JSON.parse(kept) } : c;
  }, { network: TESTNET, signsMessages: true, ...cfg });
}

/** The wallet switches account or locks, as it would outside the page. */
export async function changeWallet(page: Page, s: Partial<TestWallet>) {
  await page.evaluate((x) => {
    sessionStorage.setItem("test.wallet.override", JSON.stringify({ ...JSON.parse(sessionStorage.getItem("test.wallet.override") ?? "{}"), ...x }));
    Object.assign((window as unknown as { __testWallet: object }).__testWallet, x);
  }, s);
}

export async function walletPage(browser: Browser, cfg: Partial<TestWallet> = {}) {
  const ctx = await browser.newContext();
  const secret = cfg.secret ?? Keypair.random().secret();
  await withWallet(ctx, { ...cfg, secret });
  const page = await ctx.newPage();
  return { ctx, page, secret, address: Keypair.fromSecret(secret).publicKey() };
}

export const shortAddress = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
export const keyMessages = (p: Page) => p.evaluate(() => ((window as unknown as { __testWalletLog?: string[] }).__testWalletLog ?? []).filter((x) => x === "message").length);

/** Waits for `want`; fails at once with the page's own error text if an error shows instead. */
export async function expectOrError(page: Page, want: string, timeout: number) {
  const err = page.getByTestId("error");
  await expect(page.getByTestId(want).or(err).first()).toBeAttached({ timeout });
  if (await err.isVisible()) throw new Error(`${want}: ${await err.innerText()}`);
}

/** Funds the account from friendbot if the page offers it, before `next` shows. */
export async function fundIfAsked(page: Page, next: string) {
  const gate = page.getByTestId("fund-gate");
  await expect(gate.or(page.getByTestId(next)).first()).toBeVisible({ timeout: 60_000 });
  if (await gate.isVisible()) {
    await page.getByTestId("friendbot").click();
    await expect(gate).toHaveCount(0, { timeout: 90_000 });
  }
}

/** With SHOTS_DIR set, saves the page at desktop and phone width (for looking at, never compared). */
export async function shot(page: Page, name: string) {
  if (!process.env.SHOTS_DIR) return;
  const before = page.viewportSize();
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}-${width}.png`, fullPage: true });
  }
  if (before) await page.setViewportSize(before);
}
