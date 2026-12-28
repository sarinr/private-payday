// Wallet flows with the test-only wallet build (WALLET_BASE_URL), which has the real wallet's interface
// and is never in the production build. A reload at every step.
import { Keypair } from "@stellar/stellar-sdk";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { forgetBefore, latestLedger } from "./old-rpc.ts";

const BASE = process.env.WALLET_BASE_URL;
/** VIDEO=<dir> records every context here (for review; recordings are not committed). */
const video = process.env.VIDEO_DIR ? { recordVideo: { dir: process.env.VIDEO_DIR, size: { width: 1280, height: 800 } } } : {};
const TESTNET = "Test SDF Network ; September 2015";

async function withWallet(ctx: BrowserContext, cfg: { secret: string; network?: string; signsMessages?: boolean; rejectNext?: number; locked?: boolean }) {
  await ctx.addInitScript((c) => {
    const w = window as unknown as { __testWallet: unknown };
    // A test can change the wallet before a reload (sessionStorage keeps it per tab).
    const kept = sessionStorage.getItem("test.wallet.override");
    w.__testWallet = kept ? { ...c, ...JSON.parse(kept) } : c;
  }, { network: TESTNET, signsMessages: true, ...cfg });
}

/** Storage that throws on every write, as when it is blocked or full. */
async function blockStorage(ctx: BrowserContext) {
  await ctx.addInitScript(() => {
    const keep = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k.startsWith("test.")) return keep.call(this, k, v);
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    };
  });
}

async function start(page: Page, task: "pay" | "paid" = "pay") {
  await page.goto(`${BASE}/payroll`);
  await page.getByTestId(task === "pay" ? "task-pay" : "task-paid").click();
  await page.getByTestId("acct-wallet").click();
  await page.getByTestId("start-go").click();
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

/** Fails with the page's own error text if an error shows instead of `want`. */
async function expectOrError(page: Page, want: string, timeout: number) {
  const err = page.getByTestId("error");
  await expect(page.getByTestId(want).or(err)).toBeVisible({ timeout });
  if (await err.isVisible()) throw new Error(`${want}: ${await err.innerText()}`);
}

async function invitedWorker(browser: Browser, link: string, kind: "wallet" | "temp", opts: { blocked?: boolean } = {}) {
  const ctx = await browser.newContext(video);
  const secret = Keypair.random().secret();
  if (kind === "wallet") await withWallet(ctx, { secret });
  if (opts.blocked) await blockStorage(ctx);
  const page = await ctx.newPage();
  await page.goto(link.replace(/^https?:\/\/[^/]+/, BASE!));
  await expect(page.getByTestId("join-panel")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId(kind === "wallet" ? "join-wallet" : "join-temp").click();
  await expect(page.getByTestId("join-waiting").or(page.getByTestId("error"))).toBeAttached({ timeout: 300_000 });
  if (await page.getByTestId("error").isVisible()) throw new Error(`join failed: ${await page.getByTestId("error").innerText()}`);
  return { ctx, page, address: kind === "wallet" ? Keypair.fromSecret(secret).publicKey() : "" };
}

test.describe("wallet", () => {
  test.skip(!BASE, "set WALLET_BASE_URL to a wallet-test build");
  test.describe.configure({ mode: "serial" });
  // On failure, print what every open page said.
  test.afterEach(async ({ browser }, info) => {
    if (info.status === info.expectedStatus) return;
    for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) console.log(`PAGE ${i} ${p.url()}:\n${(await p.locator("body").innerText({ timeout: 5_000 }).catch(() => "")).slice(0, 1500)}\n`);
  });

  test("a wallet that cannot sign messages gets a clear explanation", async ({ browser }) => {
    const ctx = await browser.newContext(video);
    await withWallet(ctx, { secret: Keypair.random().secret(), signsMessages: false });
    const page = await ctx.newPage();
    await start(page);
    await fundIfAsked(page);
    await page.getByTestId("currency-go").click();
    await page.getByTestId("create-keys").click();
    await expect(page.getByTestId("error")).toContainText("This wallet can't sign messages, so it can't create private payday keys.");
    await ctx.close();
  });

  test("the wrong network is refused at connect", async ({ browser }) => {
    const ctx = await browser.newContext(video);
    await withWallet(ctx, { secret: Keypair.random().secret(), network: "Public Global Stellar Network ; September 2015" });
    const page = await ctx.newPage();
    await start(page);
    await expect(page.getByTestId("error")).toContainText("not on Stellar testnet");
    await ctx.close();
  });

  test("declining sends nothing, the note closes, it can be tried again; an account change stops the flow", async ({ browser }) => {
    test.setTimeout(300_000);
    const ctx = await browser.newContext(video);
    await withWallet(ctx, { secret: Keypair.random().secret(), rejectNext: 1 });
    const page = await ctx.newPage();
    await start(page);
    // The first request (connect) is declined: back to normal, with a closable note in the start panel.
    await expect(page.getByTestId("declined")).toHaveText(/You declined\. Nothing was sent\./, { timeout: 30_000 });
    await page.getByTestId("close-error").click();
    await expect(page.getByTestId("declined")).toHaveCount(0);
    await page.getByTestId("start-go").click();
    await fundIfAsked(page);
    await page.getByTestId("currency-go").click();
    await page.getByTestId("create-keys").click();
    await expect(page.getByTestId("company-name")).toBeVisible({ timeout: 60_000 });
    // The wallet switches account before the next signature.
    await page.evaluate((s) => window.__testWalletChange?.({ secret: s }), Keypair.random().secret());
    await page.getByTestId("company-name").fill("Switch Co");
    await page.getByTestId("create-company").click();
    await expect(page.getByTestId("error")).toContainText("switched to another account", { timeout: 120_000 });
    // Editing the field clears the error.
    await page.getByTestId("company-name").fill("Switch Co 2");
    await expect(page.getByTestId("error")).toHaveCount(0);
    await ctx.close();
  });

  test("after a reload the wallet shows at once, with no popup; a locked wallet says so", async ({ browser }) => {
    const ctx = await browser.newContext(video);
    await withWallet(ctx, { secret: Keypair.random().secret() });
    const page = await ctx.newPage();
    await start(page);
    await fundIfAsked(page);
    await page.reload();
    // No flash of "Connect wallet": the saved wallet is shown before the check answers.
    await expect(page.getByTestId("wallet-menu")).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId("connect")).toHaveCount(0);
    await expect(page.getByTestId("currency-go")).toBeVisible();
    await page.evaluate(() => sessionStorage.setItem("test.wallet.override", JSON.stringify({ locked: true })));
    await page.reload();
    await expect(page.getByTestId("wallet-status")).toHaveAttribute("data-status", "locked");
    await expect(page.getByTestId("wallet-status")).toContainText("is locked. Unlock it, then check again.");
    await page.evaluate(() => sessionStorage.setItem("test.wallet.override", JSON.stringify({ locked: false })));
    await page.reload();
    await expect(page.getByTestId("wallet-status")).toHaveCount(0);
    await page.getByTestId("wallet-menu").click();
    await page.getByTestId("wallet-menu-disconnect").click();
    await expect(page.getByTestId("connect")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("connect")).toBeVisible();
    await ctx.close();
  });

  test("a payroll with invited workers: sign and decline, wallet and temporary account, storage blocked, a reload at every step", async ({ browser, browserName }) => {
    // Only Chromium can grant clipboard reading; elsewhere the links come from the page's own data.
    const clip = browserName === "chromium";
    test.setTimeout(1_800_000);
    const t0 = Date.now();
    const mark = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);
    const emp = await browser.newContext({ ...(clip ? { permissions: ["clipboard-read", "clipboard-write"] } : {}), ...video });
    await withWallet(emp, { secret: Keypair.random().secret() });
    const ep = await emp.newPage();
    await start(ep);
    await fundIfAsked(ep);
    // Test dollars: the test wallet holds no Circle testnet USDC.
    await ep.getByText("Test dollars from this demo's faucet").click();
    await ep.getByTestId("currency-go").click();
    await ep.getByTestId("create-keys").click();
    await expect(ep.getByTestId("company-name")).toBeVisible({ timeout: 60_000 });
    await ep.getByTestId("company-name").fill("Invite Co");
    await ep.getByTestId("create-company").click();
    await expectOrError(ep, "team", 300_000);
    mark("company");
    // Reload on Team: the same step, with no key message needed to see it.
    await ep.reload();
    await expect(ep.getByTestId("team")).toBeVisible({ timeout: 60_000 });
    const names = ["Ben", "Cy", "Dee", "Eve"];
    for (const n of names) {
      await ep.getByTestId("invite-name").fill(n);
      await ep.getByTestId("invite-add").click();
    }
    const links: string[] = [];
    for (let i = 0; i < names.length; i++) {
      if (clip) {
        await ep.getByTestId("copy-invite").nth(i).click();
        links.push(await ep.evaluate(() => navigator.clipboard.readText()));
      } else {
        links.push(await ep.evaluate((n) => {
          const b = JSON.parse(sessionStorage.getItem("payday.book.v2") ?? "{}") as { company: { vault: string }; team: { invite: string }[] };
          return `${location.origin}/join#v=${b.company.vault}&i=${b.team[n]!.invite}`;
        }, i));
      }
    }
    expect(new Set(links).size).toBe(4);
    for (const l of links) {
      expect(l).toMatch(/\/join#v=C[A-Z0-9]{55}&i=[0-9a-f]{64}$/);
      expect(l).not.toMatch(/Ben|Cy|Dee|Eve|salary|S[A-Z0-9]{55}/);
    }

    // Ben: wallet with storage blocked (signs). Cy: temporary account (signs). Dee: wallet (declines). Eve: temporary account (declines).
    const [ben, cy, dee, eve] = await Promise.all([
      invitedWorker(browser, links[0]!, "wallet", { blocked: true }),
      invitedWorker(browser, links[1]!, "temp"),
      invitedWorker(browser, links[2]!, "wallet"),
      invitedWorker(browser, links[3]!, "temp"),
    ]);
    mark("four workers joined at once");
    // A joined wallet worker reloads: recognised from the chain, waiting, with no key message (nothing to open yet).
    await dee.page.reload();
    await expect(dee.page.getByTestId("join-waiting")).toBeAttached({ timeout: 60_000 });
    await expect(dee.page.getByTestId("unlock")).toHaveCount(0);
    expect(await dee.page.evaluate(() => (window.__testWalletLog ?? []).filter((x) => x === "message").length)).toBe(0);
    mark("a joined wallet worker reloaded: waiting, no key message");

    await expect(ep.getByTestId("confirm-join")).toHaveCount(4, { timeout: 120_000 });
    for (let i = 0; i < 4; i++) await ep.getByTestId("confirm-join").first().click();
    mark("employer confirmed four joins");
    for (let i = 0; i < 4; i++) await ep.getByTestId(`salary-${i}`).fill(["2500.00", "2600.00", "2700.00", "2800.00"][i]!);
    // The employer reloaded on Team: sending offers needs the keys, so the button asks for the key message first.
    await ep.getByTestId("unlock").click();
    await ep.getByTestId("send-offers").click();
    await expect(ep.getByTestId("send-offers")).toHaveCount(0, { timeout: 180_000 });
    mark("offers sent");

    // Sign and decline: no error after a confirmed transaction, with or without a payroll book, storage blocked or not.
    // Dee reloaded before the offer: the page asks for the key message only now, to open it.
    await expect(dee.page.getByTestId("unlock-offer")).toBeVisible({ timeout: 180_000 });
    await dee.page.getByTestId("unlock-offer").click();
    for (const [w, act, salary] of [[ben, "sign-offer", "2,500.00"], [cy, "sign-offer", "2,600.00"], [dee, "decline-offer", "2,700.00"], [eve, "decline-offer", "2,800.00"]] as const) {
      await expect(w.page.getByTestId("offer")).toBeVisible({ timeout: 180_000 });
      await expect(w.page.getByTestId("salary")).toHaveText(salary);
      await w.page.getByTestId(act).click();
      await expect(w.page.getByTestId("offer")).toHaveCount(0, { timeout: 180_000 });
      await expect(w.page.getByTestId("error")).toHaveCount(0);
    }
    mark("signed and declined");
    // After a reload, a declined offer shows as declined, with no key message.
    await dee.page.reload();
    await expect(dee.page.getByTestId("declined-offer")).toBeAttached({ timeout: 60_000 });
    expect(await dee.page.evaluate(() => (window.__testWalletLog ?? []).filter((x) => x === "message").length)).toBe(0);

    // Employer reloads on Money: the key message is asked for only to open the salaries.
    await expect(ep.getByTestId("money")).toBeVisible({ timeout: 120_000 });
    await ep.reload();
    await expect(ep.getByTestId("money")).toBeVisible({ timeout: 60_000 });
    await ep.getByTestId("unlock").click();
    await expect(ep.getByTestId("total")).toHaveText("5,100.00", { timeout: 60_000 });
    await ep.getByText("In about 4 minutes (testnet demo)").click();
    await ep.getByTestId("lock").click();
    await expectOrError(ep, "payday", 300_000);
    mark("locked");
    await ep.reload();
    await expect(ep.getByTestId("payday")).toBeVisible({ timeout: 60_000 });
    await ep.getByTestId("unlock").click();
    await ep.getByTestId("prepare").click();
    await ep.getByTestId("prepare-confirm").click();
    await expectOrError(ep, "payday-set", 600_000);
    mark("payday set");
    await ep.reload();
    await expect(ep.getByTestId("payday-set")).toBeVisible({ timeout: 60_000 });
    await expect(ep.getByTestId("pay-team")).toBeEnabled({ timeout: 420_000 });
    await ep.getByTestId("pay-team").click();
    await expectOrError(ep, "paid", 300_000);
    mark("paid");

    // Ben (wallet, storage blocked) reloads: nothing could be saved, so the wallet connects again (no second join), unlocks, then withdraws.
    await ben.page.reload();
    await ben.page.getByTestId("join-wallet").click();
    await ben.page.getByTestId("unlock").click();
    await expect(ben.page.getByTestId("balance")).toContainText("2,500.00", { timeout: 180_000 });
    await ben.page.getByTestId("withdraw-open").click();
    await ben.page.getByTestId("withdraw-amount").fill("100");
    await ben.page.getByTestId("withdraw-confirm").click();
    await expect(ben.page.getByTestId("balance")).toContainText("2,400.00", { timeout: 300_000 });
    await expect(ben.page.getByTestId("error")).toHaveCount(0);
    // Cy (temporary account) sends privately to Ben.
    await expect(cy.page.getByTestId("balance")).toContainText("2,600.00", { timeout: 180_000 });
    await cy.page.getByTestId("send-open").click();
    await cy.page.getByTestId("send-to").fill(ben.address);
    await cy.page.getByTestId("send-amount").fill("50");
    await cy.page.getByTestId("send-confirm").click();
    await expect(cy.page.getByTestId("balance")).toContainText("2,550.00", { timeout: 300_000 });
    await expect(cy.page.getByTestId("error")).toHaveCount(0);
    // Ben sends some back; Cy withdraws.
    await expect(ben.page.getByTestId("balance")).toContainText("2,450.00", { timeout: 180_000 });
    const cyAddress = await cy.page.evaluate(() => (JSON.parse(sessionStorage.getItem("payday.joiner.v1") ?? "{}") as { address: string }).address);
    await ben.page.getByTestId("send-open").click();
    await ben.page.getByTestId("send-to").fill(cyAddress);
    await ben.page.getByTestId("send-amount").fill("25");
    await ben.page.getByTestId("send-confirm").click();
    await expect(ben.page.getByTestId("balance")).toContainText("2,425.00", { timeout: 300_000 });
    await expect(cy.page.getByTestId("balance")).toContainText("2,575.00", { timeout: 180_000 });
    await cy.page.getByTestId("withdraw-open").click();
    await cy.page.getByTestId("withdraw-amount").fill("75");
    await cy.page.getByTestId("withdraw-confirm").click();
    await expect(cy.page.getByTestId("balance")).toContainText("2,500.00", { timeout: 300_000 });
    mark("sends and withdrawals");

    // Cy's backup (a temporary account: plain text, after a warning) opens the money in a clean browser
    // whose RPC has dropped every earlier event, and a withdrawal works there.
    await cy.page.getByTestId("backup-download").click();
    await expect(cy.page.getByText("anyone with it can spend this test money")).toBeVisible();
    const [dl] = await Promise.all([cy.page.waitForEvent("download"), cy.page.getByTestId("backup-download").click()]);
    const backup = (await dl.path())!;
    const clean = await browser.newContext(video);
    await forgetBefore(clean, { at: (await latestLedger()) + 1 });
    const cp = await clean.newPage();
    await cp.goto(links[1]!.replace(/^https?:\/\/[^/]+/, BASE!));
    await expect(cp.getByTestId("join-load-backup")).toBeVisible({ timeout: 60_000 });
    await cp.getByTestId("join-backup-file").setInputFiles(backup);
    await expect(cp.getByTestId("balance")).toContainText("2,500.00", { timeout: 180_000 });
    await cp.getByTestId("withdraw-open").click();
    await cp.getByTestId("withdraw-amount").fill("20");
    await cp.getByTestId("withdraw-confirm").click();
    await expect(cp.getByTestId("balance")).toContainText("2,480.00", { timeout: 300_000 });
    await expect(cp.getByTestId("error")).toHaveCount(0);
    await clean.close();
    mark("a temporary account's backup: opened in a clean browser, then withdrew");

    // The next month with the same team: prepared payday again; two payments in My pay; both months verified.
    await expect(ep.getByTestId("paid")).toBeVisible();
    await ep.getByTestId("next-month").click();
    await expect(ep.getByTestId("money")).toBeVisible({ timeout: 120_000 });
    // The page reloaded on payday: the keys are asked for again, once.
    await ep.getByTestId("unlock").click();
    await expect(ep.getByTestId("total")).toHaveText("5,100.00", { timeout: 60_000 });
    await expect(ep.getByText("31 January")).toBeVisible();
    await ep.getByText("In about 4 minutes (testnet demo)").click();
    await ep.getByTestId("lock").click();
    await expectOrError(ep, "payday", 300_000);
    await ep.getByTestId("prepare").click();
    await ep.getByTestId("prepare-confirm").click();
    await expectOrError(ep, "payday-set", 600_000);
    await expect(ep.getByTestId("pay-team")).toBeEnabled({ timeout: 420_000 });
    await ep.getByTestId("pay-team").click();
    await expectOrError(ep, "paid", 300_000);
    mark("second month paid");
    // Two salaries from the company (Ben also received Cy's private send).
    await expect(ben.page.getByTestId("pay-row-received").filter({ hasText: "Invite Co" })).toHaveCount(2, { timeout: 180_000 });
    const months = await ep.evaluate(() => (JSON.parse(sessionStorage.getItem("payday.book.v2") ?? "{}") as { company: { vault: string }; months?: number[] }));
    expect(months.months?.length).toBe(2);
    for (const m of months.months!) {
      await ep.goto(`${BASE}/verify/${months.company.vault}/${m}`);
      await expect(ep.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 180_000 });
      await expect(ep.getByTestId("checks").locator("li.ok")).toHaveCount(7);
      console.log(`CHECK LINK wallet: /verify/${months.company.vault}/${m}`);
    }
    for (const c of [emp, ben.ctx, cy.ctx, dee.ctx, eve.ctx]) await c.close();
  });

  test("get paid with a wallet: a reload at every step continues the demo company", async ({ browser }) => {
    test.setTimeout(1_200_000);
    const ctx = await browser.newContext(video);
    await withWallet(ctx, { secret: Keypair.random().secret() });
    const page = await ctx.newPage();
    await start(page, "paid");
    await fundIfAsked(page, "create-keys");
    await page.getByTestId("create-keys").click();
    await page.getByTestId("get-paid-go").click();
    await expect(page.getByTestId("demo-company")).toBeVisible({ timeout: 300_000 });
    await page.reload();
    await page.getByTestId("unlock").click();
    await expect(page.getByTestId("offer")).toBeVisible({ timeout: 600_000 });
    await page.reload();
    await page.getByTestId("unlock").click();
    await page.getByTestId("sign-offer").click();
    await expect(page.getByTestId("my-pay")).toBeVisible({ timeout: 180_000 });
    await page.reload();
    await page.getByTestId("unlock").click();
    await expect(page.getByTestId("balance")).toContainText("3,150.00", { timeout: 900_000 });
    await page.getByTestId("withdraw-open").click();
    await page.getByTestId("withdraw-amount").fill("150");
    await page.getByTestId("withdraw-confirm").click();
    await expect(page.getByTestId("balance")).toContainText("3,000.00", { timeout: 300_000 });
    await ctx.close();
  });
});
