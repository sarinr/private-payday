// "Get paid" from a fresh start, as many times as asked (--repeat-each): the
// demo company runs once per tab, so each visitor account sends exactly one
// join transaction and no failed one, and a wallet gets one approval per step.
// Counted on chain (Horizon) when the offer appears.
import { Keypair } from "@stellar/stellar-sdk";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const WALLET = process.env.WALLET_BASE_URL;
const HORIZON = "https://horizon-testnet.stellar.org";

async function sentBy(address: string): Promise<{ ok: number; failed: number }> {
  const r = (await (await fetch(`${HORIZON}/accounts/${address}/transactions?include_failed=true&limit=50`)).json()) as { _embedded?: { records: { source_account: string; successful: boolean }[] } };
  const mine = (r._embedded?.records ?? []).filter((t) => t.source_account === address);
  return { ok: mine.filter((t) => t.successful).length, failed: mine.filter((t) => !t.successful).length };
}

async function startGetPaid(page: Page, base: string, account: "temp" | "wallet") {
  await page.goto(`${base}/payroll`);
  await page.getByTestId("task-paid").click();
  await page.getByTestId(account === "temp" ? "acct-temp" : "acct-wallet").click();
  await page.getByTestId("start-go").click();
  if (account === "wallet") {
    const gate = page.getByTestId("fund-gate");
    await expect(gate.or(page.getByTestId("create-keys"))).toBeVisible({ timeout: 60_000 });
    if (await gate.isVisible()) await page.getByTestId("friendbot").click();
    await page.getByTestId("create-keys").click();
  }
  await page.getByTestId("get-paid-go").click();
  const err = page.getByTestId("error");
  await expect(page.getByTestId("offer").or(err)).toBeVisible({ timeout: 300_000 });
  if (await err.isVisible()) throw new Error(`error before the offer: ${await err.innerText()}`);
}

test("get paid, fresh start, temporary account: one join, no failed transaction", async ({ page }, info) => {
  test.skip(info.project.name !== "chrome", "counted in Chrome");
  test.setTimeout(400_000);
  await startGetPaid(page, "", "temp");
  const secret = await page.evaluate(() => (JSON.parse(sessionStorage.getItem("payday.visitor.v1") ?? "{}") as { secret: string }).secret);
  const n = await sentBy(Keypair.fromSecret(secret).publicKey());
  console.log(`temporary visitor: ${n.ok} sent, ${n.failed} failed`);
  expect(n).toEqual({ ok: 1, failed: 0 });
});

test("get paid, fresh start, test wallet: one join, one approval per step", async ({ browser }, info) => {
  test.skip(!WALLET || info.project.name !== "chrome", "needs the wallet-test build; counted in Chrome");
  test.setTimeout(400_000);
  const secret = Keypair.random().secret();
  const ctx = await browser.newContext();
  await ctx.addInitScript((c) => ((window as unknown as { __testWallet: unknown }).__testWallet = c), { secret, network: "Test SDF Network ; September 2015", signsMessages: true });
  const page = await ctx.newPage();
  await startGetPaid(page, WALLET!, "wallet");
  const log = await page.evaluate(() => (window as unknown as { __testWalletLog?: string[] }).__testWalletLog ?? []);
  const n = await sentBy(Keypair.fromSecret(secret).publicKey());
  console.log(`wallet visitor: ${n.ok} sent, ${n.failed} failed; approvals ${log.join(", ")}`);
  expect(log.filter((l) => l.startsWith("tx:"))).toEqual(["tx:join"]);
  expect(log.filter((l) => l === "message").length).toBe(2);
  expect(n).toEqual({ ok: 1, failed: 0 });
  await ctx.close();
});
