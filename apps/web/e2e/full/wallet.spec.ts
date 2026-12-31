// Full payrolls with the test wallet on testnet: offer, sign, decline and a new amount, another browser, a tab
// closed after the payday is signed, payday, withdraw, the auditor's file; and a wallet that signs with another
// account than the connected one.
import { Keypair } from "@stellar/stellar-sdk";
import type { Browser, Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { expect, test } from "../fixtures.ts";
import { WALLET, expectOrError, fundIfAsked, keyMessages, shortAddress, shot, walletPage } from "../wallet.ts";

test.afterEach(async ({ browser }, info) => {
  if (info.status === info.expectedStatus) return;
  for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) console.log(`PAGE ${i} ${p.url()}:\n${(await p.locator("body").innerText({ timeout: 5_000 }).catch(() => "")).slice(0, 1500)}\n`);
});

async function newEmployer(browser: Browser) {
  const w = await walletPage(browser);
  await w.page.goto(WALLET);
  await w.page.getByTestId("start").click();
  await w.page.getByTestId("choose-employer").click();
  await w.page.getByTestId("create-start").click();
  await fundIfAsked(w.page, "currency-go");
  // The test wallet holds no Circle testnet USDC.
  await w.page.getByText("Test dollars from this demo's faucet").click();
  await w.page.getByTestId("currency-go").click();
  await w.page.getByTestId("create-keys").click();
  await expect(w.page.getByTestId("company-name")).toBeVisible({ timeout: 60_000 });
  return w;
}

async function invite(ep: Page, name: string): Promise<string> {
  await ep.getByTestId("invite-name").fill(name);
  await ep.getByTestId("invite-add").click();
  await expect(ep.getByTestId("invite-made")).toContainText(name);
  const link = await ep.getByTestId("invite-made-link").innerText();
  expect(link).toMatch(/\/join#v=C[A-Z0-9]{55}&i=[0-9a-f]{64}$/);
  return link;
}

/** The company of a wallet that ran it in another browser, with nothing kept here. */
async function sameEmployer(browser: Browser, secret: string) {
  const w = await walletPage(browser, { secret });
  await w.page.goto(`${WALLET}/employer`);
  await w.page.getByTestId("guest-connect").click();
  await w.page.getByTestId("next-step").click({ timeout: 120_000 });
  return w;
}

/** Prepares payday and closes the tab when the signed plan is on chain and its first upload is about to be sent. */
async function closeAfterSigning(page: Page) {
  let sends = 0;
  const closed = new Promise<void>((done) => {
    void page.route("https://soroban-testnet.stellar.org/**", async (r) => {
      if (/"method":\s*"sendTransaction"/.test(r.request().postData() ?? "") && ++sends >= 2) {
        // Dropped first: a request that is only held is sent when its page closes.
        await r.abort();
        if (sends === 2) await page.close().then(done);
        return;
      }
      return r.continue().catch(() => undefined);
    });
  });
  await page.getByTestId("prepare").click();
  await page.getByTestId("prepare-confirm").click();
  await closed;
}

async function join(browser: Browser, link: string, kind: "wallet" | "temp") {
  const w = kind === "wallet" ? await walletPage(browser) : { ctx: await browser.newContext(), page: null };
  const page = w.page ?? (await w.ctx.newPage());
  await page.goto(link);
  await page.getByTestId(kind === "wallet" ? "join-wallet" : "join-temp").click();
  // A wallet goes on in its dashboard, a temporary account on the invite page.
  await expectOrError(page, kind === "wallet" ? "state-waiting" : "join-waiting", 300_000);
  return { ctx: w.ctx, page, link };
}

test("a payroll with a wallet: a declined offer and a new amount, another browser, a tab closed after signing, payday, proof, withdrawal", async ({ browser }) => {
  test.setTimeout(1_800_000);
  const t0 = Date.now();
  const mark = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);
  const emp = await newEmployer(browser);
  let ep = emp.page;
  await ep.getByTestId("company-name").fill("Invite Co");
  await ep.getByTestId("create-company").click();
  await expectOrError(ep, "team", 300_000);
  mark("company");
  const links = [await invite(ep, "Ben"), await invite(ep, "Cy"), await invite(ep, "Eve"), await invite(ep, "Dee")];
  const [ben, cy, eve, dee] = await Promise.all([join(browser, links[0]!, "wallet"), join(browser, links[1]!, "wallet"), join(browser, links[2]!, "temp"), join(browser, links[3]!, "wallet")]);
  mark("four workers joined at once");
  await expect(ep.getByTestId("confirm-join")).toHaveCount(4, { timeout: 120_000 });
  for (let i = 0; i < 4; i++) await ep.getByTestId("confirm-join").first().click();
  for (const [i, s] of ["2500.00", "2600.00", "2400.00", "2700.00"].entries()) await ep.getByTestId(`salary-${i}`).fill(s);
  await ep.getByTestId("send-offers").click();
  await expect(ep.getByTestId("send-offers")).toHaveCount(0, { timeout: 180_000 });
  mark("offers sent");

  // Cy comes back after a reload: the offer is announced without a key message, and opened with one.
  await cy.page.reload();
  await cy.page.getByTestId("unlock-offer").click({ timeout: 180_000 });
  await ben.page.getByTestId("unlock-offer").or(ben.page.getByTestId("offer")).first().waitFor({ timeout: 180_000 });
  if (await ben.page.getByTestId("unlock-offer").isVisible()) await ben.page.getByTestId("unlock-offer").click();
  await shot(ben.page, "employee-offer");
  const answer = async (page: Page, act: "sign-offer" | "decline-offer", salary: string) => {
    await expect(page.getByTestId("salary")).toHaveText(salary, { timeout: 180_000 });
    await page.getByTestId(act).click();
    await expect(page.getByTestId("offer")).toHaveCount(0, { timeout: 180_000 });
    await expect(page.getByTestId("error")).toHaveCount(0);
  };
  await answer(dee.page, "decline-offer", "2,700.00");
  await expect(dee.page.getByTestId("state-declined")).toBeVisible({ timeout: 60_000 });
  await answer(eve.page, "decline-offer", "2,400.00");
  await expect(eve.page.getByTestId("declined-offer")).toBeAttached({ timeout: 60_000 });
  mark("two declined");
  // Offer again, with a reload before and after: the declined agreement does not come back into the row.
  await expect(ep.getByTestId("offer-again")).toHaveCount(2, { timeout: 60_000 });
  await ep.getByTestId("offer-again").first().click();
  await ep.reload();
  await expect(ep.getByTestId("salary-2")).toHaveValue("", { timeout: 60_000 });
  await ep.getByTestId("offer-again").click();
  await ep.reload();
  await expect(ep.getByTestId("salary-3")).toBeVisible({ timeout: 60_000 });
  // Longer than two reads of the chain.
  await ep.waitForTimeout(11_000);
  await expect(ep.getByTestId("offer-again")).toHaveCount(0);
  await ep.getByTestId("unlock").click();
  await ep.getByTestId("salary-2").fill("2450.00");
  await ep.getByTestId("salary-3").fill("2750.00");
  await ep.getByTestId("send-offers").click();
  await expect(ep.getByTestId("send-offers")).toHaveCount(0, { timeout: 180_000 });
  // The invite page shows the new offer to Eve, the dashboard to Dee.
  await answer(dee.page, "sign-offer", "2,750.00");
  await answer(eve.page, "sign-offer", "2,450.00");
  mark("new amounts offered and signed");
  await answer(ben.page, "sign-offer", "2,500.00");
  await answer(cy.page, "sign-offer", "2,600.00");
  await shot(cy.page, "employee-signed");

  // The employer reloads: the page is where it was, and asks for the keys only to open the salaries.
  await expectOrError(ep, "money", 120_000);
  await ep.reload();
  await expectOrError(ep, "money", 60_000);
  expect(await keyMessages(ep)).toBe(0);
  await ep.getByTestId("unlock").click();
  await expect(ep.getByTestId("total")).toHaveText("10,300.00", { timeout: 60_000 });
  await expect(ep.getByTestId("total-reveals")).toContainText("small team");
  await ep.close();

  // Another browser with the same wallet: every salary is typed again, the second offer's too.
  const other = await sameEmployer(browser, emp.secret);
  ep = other.page;
  await ep.getByTestId("unlock").click();
  await expect(ep.getByTestId("recover-salaries")).toBeVisible({ timeout: 120_000 });
  const typed = ["2500.00", "2600.00", "2450.00", "2700.00"];
  const fields = ep.getByTestId("recover-salaries").locator("input");
  await expect(fields).toHaveCount(4);
  for (const [k, v] of typed.entries()) await fields.nth(k).fill(v);
  await ep.getByTestId("recover-save").click();
  // The declined amount is not the signed one.
  await expect(ep.getByText("Not the signed salary.")).toHaveCount(1, { timeout: 60_000 });
  await fields.nth(3).fill("2750.00");
  await ep.getByTestId("recover-save").click();
  await expect(ep.getByTestId("total")).toHaveText("10,300.00", { timeout: 60_000 });
  mark("salaries recovered in another browser");

  await ep.getByText("In about 4 minutes (testnet demo)").click();
  await ep.getByTestId("lock").click();
  await expectOrError(ep, "payday", 300_000);
  await closeAfterSigning(ep);
  mark("tab closed after signing");
  // A new tab finishes it without asking for anything.
  ep = await other.ctx.newPage();
  await ep.goto(`${WALLET}/employer`);
  await ep.getByTestId("next-step").click({ timeout: 120_000 });
  await expectOrError(ep, "payday-set", 300_000);
  expect(await keyMessages(ep)).toBe(0);
  mark("payday set from a new tab");
  await ep.getByRole("link", { name: "Back to the dashboard" }).click();
  await expect(ep.getByTestId("locked")).toHaveText("10,300.00 PTD");
  await expect(ep.getByTestId("counts")).toContainText("4 signed");
  await shot(ep, "employer-payday-set");
  await ep.getByTestId("next-step").click();
  await ep.reload();
  await expectOrError(ep, "payday-set", 60_000);
  await expect(ep.getByTestId("pay-team")).toBeEnabled({ timeout: 420_000 });
  await ep.getByTestId("pay-team").click();
  await expectOrError(ep, "paid", 300_000);
  mark("paid");

  await ep.getByRole("link", { name: "Back to the dashboard" }).click();
  await expect(ep.getByTestId("months-table")).toContainText("4 of 4", { timeout: 60_000 });
  await ep.getByTestId("access-open").click();
  await ep.getByTestId("access-unlock").click();
  await ep.getByTestId("access-password").fill("a password for the auditor");
  await expect(ep.getByTestId("access-download")).toBeDisabled();
  await ep.getByTestId("access-agree").check();
  await shot(ep, "employer-paid-access");
  const [sent] = await Promise.all([ep.waitForEvent("download"), ep.getByTestId("access-download").click()]);
  const auditor = await browser.newContext();
  const ap = await auditor.newPage();
  await ap.goto(`${WALLET}/auditor`);
  await ap.getByTestId("access-file").setInputFiles((await sent.path())!);
  await ap.getByTestId("access-open-password").fill("a password for the auditor");
  await ap.getByTestId("access-read").click();
  await expect(ap.getByTestId("audit-row")).toHaveCount(4, { timeout: 120_000 });
  await expect(ap.getByTestId("audit-total")).toHaveText("10,300.00");
  await expect(ap.getByTestId("audit-missing")).toHaveCount(0);
  await shot(ap, "auditor-month");
  await expect(ap.getByRole("button", { name: /pay|lock|withdraw|send/i })).toHaveCount(0);
  await ap.reload();
  await expect(ap.getByTestId("open-access")).toBeVisible();
  await auditor.close();
  mark("the auditor sees the same total");

  await expect(ben.page.getByTestId("balance")).toContainText("2,500.00 PTD", { timeout: 180_000 });
  await expect(ben.page.getByTestId("state-signed")).toBeVisible();
  await shot(ben.page, "employee-paid");
  await ben.page.getByTestId("prove-salary").click();
  const [dl] = await Promise.all([ben.page.waitForEvent("download"), ben.page.getByTestId("proof-download").click()]);
  const proof = (await dl.path())!;
  expect(JSON.parse(readFileSync(proof, "utf8")).v).toBe("25000000000");
  await ben.page.getByTestId("withdraw-open").click();
  await ben.page.getByTestId("withdraw-amount").fill("100");
  await ben.page.getByTestId("withdraw-confirm").click();
  await expect(ben.page.getByTestId("balance")).toContainText("2,400.00", { timeout: 300_000 });
  mark("withdrawn");

  const vault = new URLSearchParams(new URL(links[0]!).hash.slice(1)).get("v")!;
  await ep.goto(`${WALLET}/verify/${vault}`);
  await expect(ep.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 180_000 });
  await expect(ep.getByTestId("checks").locator("li.ok")).toHaveCount(7);
  await ep.goto(`${WALLET}/proof`);
  await ep.getByTestId("proof-file").setInputFiles(proof);
  await expect(ep.getByTestId("proof-result")).toHaveAttribute("data-result", "PAID", { timeout: 90_000 });
  for (const c of [emp.ctx, other.ctx, ben.ctx, cy.ctx, eve.ctx, dee.ctx]) await c.close();
});

test("a wallet that signs with another account: nothing is sent", async ({ browser }) => {
  test.setTimeout(300_000);
  const { ctx, page, address } = await newEmployer(browser);
  await page.evaluate((s) => window.__testWalletChange?.({ secret: s, silent: true }), Keypair.random().secret());
  const sends: string[] = [];
  page.on("request", (r) => {
    if (/"method":\s*"sendTransaction"/.test(r.postData() ?? "")) sends.push(r.url());
  });
  await page.getByTestId("company-name").fill("Other Account Co");
  await page.getByTestId("create-company").click();
  await expect(page.getByTestId("error")).toContainText(`Your wallet signed with another account. Switch to ${shortAddress(address)} and try again.`, { timeout: 120_000 });
  expect(await page.evaluate(() => window.__testWalletLog ?? [])).toContain("tx:create_company");
  expect(sends).toEqual([]);
  await ctx.close();
});

/** One worker, the money locked, and a tab closed after payday was signed, with none of its payments sent. */
async function lostPlan(browser: Browser, name: string) {
  const emp = await newEmployer(browser);
  await emp.page.getByTestId("company-name").fill(name);
  await emp.page.getByTestId("create-company").click();
  await expectOrError(emp.page, "team", 300_000);
  const w = await join(browser, await invite(emp.page, "Ann"), "temp");
  await emp.page.getByTestId("confirm-join").click({ timeout: 120_000 });
  await emp.page.getByTestId("salary-0").fill("1200.00");
  await emp.page.getByTestId("send-offers").click();
  await w.page.getByTestId("sign-offer").click({ timeout: 180_000 });
  await expectOrError(emp.page, "money", 180_000);
  await expect(emp.page.getByTestId("total-reveals")).toContainText("their salary");
  await emp.page.getByText("In about 4 minutes (testnet demo)").click();
  await emp.page.getByTestId("lock").click();
  await expectOrError(emp.page, "payday", 300_000);
  // Checking the vault before the lock asks the wallet for nothing.
  expect((await emp.page.evaluate(() => window.__testWalletLog ?? [])).slice(-3)).toEqual(["tx:open_run", "tx:mint", "tx:fund_run"]);
  await closeAfterSigning(emp.page);
  return { emp, w };
}

test("a signed payday whose payments are lost with the browser is discarded and prepared again", async ({ browser }) => {
  test.setTimeout(1_200_000);
  const { emp, w } = await lostPlan(browser, "Lost Plan Co");
  const { page, ctx } = await sameEmployer(browser, emp.secret);
  await expect(page.getByTestId("plan-lost")).toContainText("Payday is not set", { timeout: 120_000 });
  await page.getByTestId("unlock").click();
  await page.getByTestId("prepare-again").click();
  // This browser doesn't know the salary either: it is typed again, then payday is prepared.
  await page.getByTestId("recover-salaries").locator("input").fill("1200.00", { timeout: 180_000 });
  await page.getByTestId("recover-save").click();
  await page.getByTestId("prepare").click();
  await page.getByTestId("prepare-confirm").click();
  await expectOrError(page, "payday-set", 300_000);
  await expect(page.getByTestId("prepare-again")).toHaveCount(0);
  await expect(page.getByTestId("pay-team")).toBeEnabled({ timeout: 420_000 });
  await page.getByTestId("pay-team").click();
  await expectOrError(page, "paid", 300_000);
  await expect(w.page.getByTestId("balance")).toContainText("1,200.00 PTD", { timeout: 180_000 });
  for (const c of [emp.ctx, ctx, w.ctx]) await c.close();
});

test("a signed payday that was lost and is over: discarded, then paid the ordinary way until it is verified", async ({ browser }) => {
  test.setTimeout(1_200_000);
  const { emp, w } = await lostPlan(browser, "Late Plan Co");
  const { page, ctx } = await sameEmployer(browser, emp.secret);
  await expect(page.getByTestId("plan-lost")).toContainText("Payday has passed", { timeout: 420_000 });
  await page.getByTestId("unlock").click();
  await expect(page.getByTestId("prepare-again")).toHaveText(/Discard the unfinished payday/);
  await page.getByTestId("prepare-again").click();
  await page.getByTestId("recover-salaries").locator("input").fill("1200.00", { timeout: 180_000 });
  await page.getByTestId("recover-save").click();
  await expectOrError(page, "pay-ordinary", 120_000);
  await page.getByTestId("pay-now").click();
  await expectOrError(page, "paid", 300_000);
  await expect(w.page.getByTestId("balance")).toContainText("1,200.00 PTD", { timeout: 180_000 });
  const vault = new URLSearchParams(new URL(w.link).hash.slice(1)).get("v")!;
  await page.goto(`${WALLET}/verify/${vault}`);
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 180_000 });
  for (const c of [emp.ctx, ctx, w.ctx]) await c.close();
});
