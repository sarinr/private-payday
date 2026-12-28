// Every screen as a returning user, in a clean browser with the same wallet: the right month and step,
// no worker missing, and the key message asked for only when there is something to open.
// Employer: no workers, an unanswered offer, an unfinished month. Worker: waiting, offer, declined,
// signed, paid. (A paid month: e2e/wallet-return.spec.ts.) Needs WALLET_BASE_URL.
import { Keypair } from "@stellar/stellar-sdk";
import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const BASE = process.env.WALLET_BASE_URL;
const TESTNET = "Test SDF Network ; September 2015";
const messages = (p: Page) => p.evaluate(() => (window.__testWalletLog ?? []).filter((x) => x === "message").length);

async function walletPage(browser: Browser, secret: string) {
  const ctx = await browser.newContext();
  await ctx.addInitScript((c) => ((window as unknown as { __testWallet: unknown }).__testWallet = c), { secret, network: TESTNET, signsMessages: true });
  return { ctx, page: await ctx.newPage() };
}

async function expectOrError(page: Page, want: string, timeout: number) {
  const err = page.getByTestId("error");
  // Some screens are marked by an empty element: attached is enough.
  await expect(page.getByTestId(want).or(err).first()).toBeAttached({ timeout });
  if (await err.isVisible()) throw new Error(`${want}: ${await err.innerText()}`);
}

/** The employer opens Pay a team with their wallet; the page finds the company from the key message. */
async function employerReturns(browser: Browser, secret: string) {
  const { ctx, page } = await walletPage(browser, secret);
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
  await page.getByTestId("create-keys").click();
  return { ctx, page };
}

/** A worker opens their invite link in a clean browser and presses "Join with my wallet". */
async function workerReturns(browser: Browser, secret: string, link: string) {
  const { ctx, page } = await walletPage(browser, secret);
  await page.goto(link.replace(/^https?:\/\/[^/]+/, BASE!));
  await page.getByTestId("join-wallet").click();
  return { ctx, page };
}

test.describe("returning users", () => {
  test.skip(!BASE, "set WALLET_BASE_URL to a wallet-test build");

  test("employer and worker screens in a clean browser", async ({ browser }) => {
    test.setTimeout(2_400_000);
    const log: string[] = [];
    const say = (s: string) => {
      log.push(s);
      console.log(`RETURNING ${s}`);
    };
    const emp = Keypair.random().secret();
    const first = await employerReturns(browser, emp);
    const ep = first.page;
    await expect(ep.getByTestId("company-name")).toBeVisible({ timeout: 90_000 });
    await ep.getByTestId("company-name").fill("Returning Co");
    await ep.getByTestId("create-company").click();
    await expectOrError(ep, "team", 300_000);

    // Employer, no workers.
    {
      const r = await employerReturns(browser, emp);
      await expectOrError(r.page, "team", 120_000);
      await expect(r.page.getByTestId("add-worker")).toBeVisible();
      await expect(r.page.getByRole("table")).toHaveCount(0);
      say(`employer, no workers: Team step, ${await messages(r.page)} key message approval(s) (finding the company needs it)`);
      await r.ctx.close();
    }

    // Four wallet workers join; three get offers.
    const names = ["Wal", "Ofe", "Dec", "Sig"];
    const secrets = names.map(() => Keypair.random().secret());
    const links: string[] = [];
    for (const n of names) {
      await ep.getByTestId("invite-name").fill(n);
      await ep.getByTestId("invite-add").click();
      links.push(await ep.getByTestId("invite-made-link").innerText());
    }
    const workers = await Promise.all(secrets.map(async (s, i) => {
      const w = await workerReturns(browser, s, links[i]!);
      await expectOrError(w.page, "join-waiting", 300_000);
      return w;
    }));
    // "Wal" joined but is not confirmed, so gets no offer: they stay waiting.
    await expect(ep.getByTestId("confirm-join")).toHaveCount(4, { timeout: 180_000 });
    for (const n of names.slice(1)) await ep.getByRole("row").filter({ hasText: n }).getByTestId("confirm-join").click();
    for (const i of [1, 2, 3]) await ep.getByTestId(`salary-${i}`).fill("1000");
    await ep.getByTestId("send-offers").click();
    await expect(ep.getByTestId("send-offers")).toHaveCount(0, { timeout: 180_000 });
    for (const [i, act] of [[2, "decline-offer"], [3, "sign-offer"]] as const) {
      const p = workers[i]!.page;
      await expect(p.getByTestId("offer")).toBeVisible({ timeout: 180_000 });
      await p.getByTestId(act).click();
      await expect(p.getByTestId("offer")).toHaveCount(0, { timeout: 180_000 });
    }
    await expect(workers[1]!.page.getByTestId("offer")).toBeVisible({ timeout: 180_000 });

    // Worker screens in a clean browser.
    const check = async (i: number, testid: string, label: string) => {
      const r = await workerReturns(browser, secrets[i]!, links[i]!);
      await expectOrError(r.page, testid, 120_000);
      const n = await messages(r.page);
      expect(n, `${label}: key messages`).toBe(0);
      say(`worker, ${label}: ${testid}, ${n} key message approvals`);
      return r;
    };
    await (await check(0, "join-waiting", "waiting")).ctx.close();
    await (await check(2, "declined-offer", "declined")).ctx.close();
    await (await check(1, "unlock-offer", "unanswered offer")).ctx.close();
    await (await check(3, "unlock", "signed")).ctx.close();

    // Employer with an unanswered offer: the Team step, every worker with an agreement shown.
    {
      const r = await employerReturns(browser, emp);
      await expectOrError(r.page, "team", 120_000);
      await expect(r.page.getByTestId("team")).toContainText("Offered, waiting for a signature");
      await expect(r.page.getByTestId("team")).toContainText("Signed");
      say("employer, unanswered offer: Team step, the signed and the offered worker shown from the chain");
      await r.ctx.close();
    }

    // The offer is signed; the month is locked and payday prepared: an unfinished month.
    await workers[1]!.page.getByTestId("sign-offer").click();
    await expect(workers[1]!.page.getByTestId("offer")).toHaveCount(0, { timeout: 180_000 });
    await expectOrError(ep, "money", 180_000);
    await ep.getByText("In about 4 minutes (testnet demo)").click();
    await ep.getByTestId("lock").click();
    await expectOrError(ep, "payday", 300_000);
    await ep.getByTestId("prepare").click();
    await ep.getByTestId("prepare-confirm").click();
    await expectOrError(ep, "payday-set", 600_000);
    {
      const r = await employerReturns(browser, emp);
      await expectOrError(r.page, "payday-set", 120_000);
      await expect(r.page.getByTestId("countdown").or(r.page.getByTestId("payday-open"))).toBeVisible();
      say("employer, unfinished month: the same month, Payday step with the countdown");
      await r.ctx.close();
    }
    await expect(ep.getByTestId("pay-team")).toBeEnabled({ timeout: 420_000 });
    await ep.getByTestId("pay-team").click();
    await expectOrError(ep, "paid", 300_000);

    // A paid worker: the key message only when they press Unlock, then the balance.
    {
      const r = await check(3, "unlock", "paid");
      await r.page.getByTestId("unlock").click();
      await expect(r.page.getByTestId("balance")).toContainText("1,000.00", { timeout: 180_000 });
      say(`worker, paid: balance after ${await messages(r.page)} key message approval(s)`);
      await r.ctx.close();
    }
    for (const w of [first.ctx, ...workers.map((w) => w.ctx)]) await w.close();
    console.log(log.join("\n"));
  });
});
