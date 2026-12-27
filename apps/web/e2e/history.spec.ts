// After Stellar RPC has dropped the old events (about 7 days), the money can
// still be opened: from the state this browser kept, or from a backup file in
// a clean browser; with neither, the page says so. The "old" RPC is the real
// one, with every event before a cut-off ledger removed from its answers.
import { Keypair } from "@stellar/stellar-sdk";
import { readFileSync } from "node:fs";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { forgetBefore, latestLedger } from "./old-rpc.ts";

const BASE = process.env.WALLET_BASE_URL;
const TESTNET = "Test SDF Network ; September 2015";

async function wallet(ctx: BrowserContext, secret: string) {
  await ctx.addInitScript((c) => ((window as unknown as { __testWallet: unknown }).__testWallet = c), { secret, network: TESTNET, signsMessages: true });
}

async function balance(page: Page) {
  return page.getByTestId("balance");
}

test("the balance opens after RPC drops old events: from this browser, from a backup, and says so with neither", async ({ browser }, info) => {
  test.skip(!BASE || info.project.name !== "chrome", "needs the wallet-test build; once, in Chrome");
  test.setTimeout(1_500_000);
  const t0 = Date.now();
  const mark = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);
  const secret = Keypair.random().secret();
  const a = await browser.newContext();
  await wallet(a, secret);
  const cut = { at: 0 };
  await forgetBefore(a, cut);
  const pa = await a.newPage();
  pa.on("console", (m) => m.type() === "error" && console.log(`console: ${m.text().slice(0, 200)}`));
  await pa.goto(`${BASE}/payroll`);
  await pa.getByTestId("task-paid").click();
  await pa.getByTestId("acct-wallet").click();
  await pa.getByTestId("start-go").click();
  const gate = pa.getByTestId("fund-gate");
  await expect(gate.or(pa.getByTestId("create-keys"))).toBeVisible({ timeout: 60_000 });
  if (await gate.isVisible()) await pa.getByTestId("friendbot").click();
  await pa.getByTestId("create-keys").click();
  await pa.getByTestId("get-paid-go").click();
  await expect(pa.getByTestId("offer")).toBeVisible({ timeout: 600_000 });
  await pa.getByTestId("sign-offer").click();
  await expect(await balance(pa)).toContainText("3,150.00", { timeout: 900_000 });
  mark("paid");

  // RPC forgets everything up to now.
  const cutoff = (await latestLedger()) + 1;
  mark(`cut-off ledger ${cutoff}`);
  const book = await pa.evaluate(() => JSON.parse(sessionStorage.getItem("payday.book.v2") ?? "{}") as { company: { vault: string }; invite: string });
  mark("read the payroll from the page");
  cut.at = cutoff;
  mark("rpc now forgets older events");

  // (1) This browser kept the state: after a reload, the balance still opens.
  await pa.reload({ timeout: 60_000, waitUntil: "domcontentloaded" });
  mark("reloaded");
  await pa.getByTestId("unlock").click();
  await expect(await balance(pa)).toContainText("3,150.00", { timeout: 180_000 });
  mark("opened from the kept state");
  const [dl] = await Promise.all([pa.waitForEvent("download"), pa.getByTestId("backup-download").click()]);
  const file = (await dl.path())!;
  expect(readFileSync(file, "utf8")).not.toContain("3150");

  // (2) A clean browser, same wallet, no saved state and no backup: the page says it can't open the balance.
  const b = await browser.newContext();
  await wallet(b, secret);
  await forgetBefore(b, { at: cutoff });
  const pb = await b.newPage();
  await pb.goto(`${BASE}/join#v=${book.company.vault}&i=${book.invite}`);
  await pb.getByTestId("join-wallet").click();
  await expect(pb.getByTestId("balance-unknown")).toBeVisible({ timeout: 180_000 });
  mark("clean browser without a backup: says it can't open the balance");

  // (3) The backup opens it.
  await pb.getByTestId("backup-file").setInputFiles(file);
  await expect(await balance(pb)).toContainText("3,150.00", { timeout: 180_000 });
  mark("opened from the backup");
  await a.close();
  await b.close();
});
