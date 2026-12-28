// A wallet employer with one paid month comes back in a clean browser: the page opens the next
// month, shows the worker it found on chain, adds a second one, and pays both. Needs WALLET_BASE_URL.
import { Keypair } from "@stellar/stellar-sdk";
import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const BASE = process.env.WALLET_BASE_URL;
const TESTNET = "Test SDF Network ; September 2015";
// The first month is this month (UTC); the clean browser opens the one after.
const now = new Date();
const FIRST = now.getUTCFullYear() * 100 + now.getUTCMonth() + 1;
const NEXT = FIRST % 100 === 12 ? FIRST + 89 : FIRST + 1;
const monthName = (p: number) => new Date(Date.UTC(Math.floor(p / 100), (p % 100) - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

async function employerPage(browser: Browser, secret: string) {
  const ctx = await browser.newContext();
  await ctx.addInitScript((c) => ((window as unknown as { __testWallet: unknown }).__testWallet = c), { secret, network: TESTNET, signsMessages: true });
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
  await page.getByTestId("create-keys").click();
  return { ctx, page };
}

async function expectOrError(page: Page, want: string, timeout: number) {
  const err = page.getByTestId("error");
  // Some screens are marked by an empty element: attached is enough.
  await expect(page.getByTestId(want).or(err).first()).toBeAttached({ timeout });
  if (await err.isVisible()) throw new Error(`${want}: ${await err.innerText()}`);
}

/** A worker with a temporary account joins from the link and signs the offer. */
async function tempWorker(browser: Browser, link: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(link.replace(/^https?:\/\/[^/]+/, BASE!));
  await page.getByTestId("join-temp").click();
  await expectOrError(page, "join-waiting", 300_000);
  return { ctx, page, sign: async () => {
    await expect(page.getByTestId("offer")).toBeVisible({ timeout: 180_000 });
    await page.getByTestId("sign-offer").click();
    await expect(page.getByTestId("offer")).toHaveCount(0, { timeout: 180_000 });
  } };
}

/** Invite, join, confirm, offer: the worker at row `row` gets `salary`. */
async function hire(browser: Browser, ep: Page, name: string, row: number, salary: string) {
  await ep.getByTestId("invite-name").fill(name);
  await ep.getByTestId("invite-add").click();
  const link = await ep.getByTestId("invite-made-link").innerText();
  const w = await tempWorker(browser, link);
  await expect(ep.getByTestId("confirm-join")).toHaveCount(1, { timeout: 120_000 });
  await ep.getByTestId("confirm-join").click();
  await ep.getByTestId(`salary-${row}`).fill(salary);
  return w;
}

async function payMonth(ep: Page) {
  await ep.getByText("In about 4 minutes (testnet demo)").click();
  await ep.getByTestId("lock").click();
  await expectOrError(ep, "payday", 300_000);
  await ep.getByTestId("prepare").click();
  await ep.getByTestId("prepare-confirm").click();
  await expectOrError(ep, "payday-set", 600_000);
  await expect(ep.getByTestId("pay-team")).toBeEnabled({ timeout: 420_000 });
  await ep.getByTestId("pay-team").click();
  await expectOrError(ep, "paid", 300_000);
}

test.describe("returning wallet employer", () => {
  test.skip(!BASE, "set WALLET_BASE_URL to a wallet-test build");

  test("a clean browser finds the paid month, the worker on chain, and pays the next month with a new worker", async ({ browser }) => {
    test.setTimeout(2_400_000);
    const secret = Keypair.random().secret();
    const first = await employerPage(browser, secret);
    let ep = first.page;
    await expect(ep.getByTestId("company-name")).toBeVisible({ timeout: 60_000 });
    await expect(ep.getByTestId("team")).toHaveCount(0);
    await ep.getByTestId("company-name").fill("Return Co");
    await ep.getByTestId("create-company").click();
    await expectOrError(ep, "team", 300_000);
    // No workers yet: one title, no table, and adding a worker is the main content.
    await expect(ep.locator("h1")).toHaveCount(1);
    await expect(ep.getByRole("table")).toHaveCount(0);
    const ann = await hire(browser, ep, "Ann", 0, "1000");
    await ep.getByTestId("send-offers").click();
    await ann.sign();
    await expectOrError(ep, "money", 180_000);
    await payMonth(ep);
    const vault = await ep.evaluate(() => (JSON.parse(sessionStorage.getItem("payday.book.v2") ?? "{}") as { company: { vault: string } }).company.vault);
    await first.ctx.close();

    // A clean browser, the same wallet.
    const second = await employerPage(browser, secret);
    ep = second.page;
    await expectOrError(ep, "team", 120_000);
    await expect(ep.getByTestId("month-menu")).toContainText(monthName(NEXT));
    await expect(ep.getByTestId("team").getByRole("row")).toHaveCount(2);
    await expect(ep.getByTestId("team")).toContainText("Signed");
    await ep.getByTestId("worker-name-add").click();
    await ep.getByTestId("worker-name-input").fill("Ann");
    await ep.getByTestId("worker-name-save").click();
    const bo = await hire(browser, ep, "Bo", 1, "1200");
    await expect(ep.getByTestId("offer-start")).toHaveText(`Starts in ${monthName(NEXT)}`);
    await ep.getByTestId("send-offers").click();
    await bo.sign();
    await ep.getByTestId("team-continue").click();
    // This browser has no copy of Ann's salary: it is typed again and checked against the chain.
    await expectOrError(ep, "recover-salaries", 120_000);
    await ep.getByLabel("Ann").fill("1000");
    await ep.getByTestId("recover-save").click();
    await expectOrError(ep, "money", 60_000);
    await expect(ep.getByTestId("total")).toHaveText("2,200.00");
    await payMonth(ep);
    await expect(ep.getByTestId("paid").getByRole("row")).toHaveCount(3);
    await ep.getByTestId("month-menu").click();
    await expect(ep.getByTestId(`month-${FIRST}`)).toBeVisible();
    for (const m of [FIRST, NEXT]) {
      await ep.goto(`${BASE}/verify/${vault}/${m}`);
      await expect(ep.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 180_000 });
      await expect(ep.getByTestId("checks").locator("li.ok")).toHaveCount(7);
      console.log(`CHECK LINK returning employer: /verify/${vault}/${m}`);
    }
    for (const c of [second.ctx, ann.ctx, bo.ctx]) await c.close();
  });
});
