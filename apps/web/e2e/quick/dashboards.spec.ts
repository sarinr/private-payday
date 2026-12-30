// One quick look at each area: employer, employee, auditor and demo. Whole payrolls are in e2e/full.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Browser } from "@playwright/test";
import { expect, test } from "../fixtures.ts";
import { WALLET, keyMessages, walletPage } from "../wallet.ts";
import { writeAccessFile } from "../../src/lib/access-file.ts";

const D = JSON.parse(readFileSync(new URL("../../../../deployments/testnet-demo-v02.json", import.meta.url), "utf8")) as { network: { passphrase: string }; contracts: { factory: string; token: string }; official_run: { vault: string } };
const OFFICIAL = { vault: D.official_run.vault, factory: D.contracts.factory };

/** A connected wallet whose browser already knows the official company in the given roles. */
async function returning(browser: Browser, roles: { employer: object[]; employee: object[] }) {
  const w = await walletPage(browser);
  await w.page.goto(`${WALLET}/how`);
  await w.page.evaluate(([a, r]) => localStorage.setItem(`payday.roles.v1.testnet.${a}`, JSON.stringify(r)), [w.address, roles] as const);
  await w.page.reload();
  await w.page.getByTestId("connect").click();
  await expect(w.page.getByTestId("wallet-menu")).toBeVisible();
  return w;
}

test("employer: a guest is asked to connect; the company shows from public data, with no key message", async ({ browser, page }) => {
  await page.goto("/employer");
  await expect(page.getByTestId("guest-panel")).toBeVisible();
  await expect(page).toHaveTitle(/^Pay your team/);
  await expect(page.getByTestId("guest-panel").getByRole("link", { name: "Try the demo" })).toBeVisible();
  const w = await returning(browser, { employer: [OFFICIAL], employee: [OFFICIAL] });
  await w.page.goto(`${WALLET}/dashboard`);
  await expect(w.page).toHaveURL(/\/employer$/);
  await expect(w.page.getByTestId("months-table")).toContainText("Paid", { timeout: 60_000 });
  await expect(w.page.getByTestId("team-table").getByRole("row")).toHaveCount(6);
  await expect(w.page.getByTestId("overview")).toBeVisible();
  // The steps have their own address, a way back, and stay after a reload.
  await w.page.getByTestId("next-step").click();
  await expect(w.page).toHaveURL(/\/employer\/payroll$/);
  await w.page.reload();
  await expect(w.page.getByTestId("team")).toBeVisible({ timeout: 60_000 });
  await w.page.getByRole("link", { name: "Back to the dashboard" }).click();
  await expect(w.page.getByTestId("overview")).toBeVisible();
  const nav = w.page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText(["Employer", "Employee", "Check"]);
  await expect(nav.getByRole("link", { name: "Employer" })).toHaveAttribute("aria-current", "page");
  await nav.getByRole("link", { name: "Employee" }).click();
  await expect(w.page).toHaveURL(/\/employee$/);
  await expect(nav.getByRole("link", { name: "Employee" })).toHaveAttribute("aria-current", "page");
  expect(await keyMessages(w.page)).toBe(0);
  await w.ctx.close();
});

test("employee: companies with their status; a testnet that does not answer is never \"no company\"", async ({ browser }) => {
  const w = await returning(browser, { employer: [], employee: [OFFICIAL] });
  await w.page.goto(`${WALLET}/employee`);
  await expect(w.page.getByTestId("state-waiting")).toBeVisible({ timeout: 60_000 });
  await expect(w.page.getByText("Open your invite link once to add the company here.")).toBeVisible();
  expect(await keyMessages(w.page)).toBe(0);
  await w.ctx.close();
  const n = await walletPage(browser);
  await n.ctx.route("https://soroban-testnet.stellar.org/**", (r) => r.abort());
  await n.page.goto(`${WALLET}/employee`);
  await n.page.getByTestId("guest-connect").click();
  await expect(n.page.getByTestId("roles-failed")).toBeVisible({ timeout: 90_000 });
  await expect(n.page.getByTestId("no-company")).toHaveCount(0);
  await n.ctx.unroute("https://soroban-testnet.stellar.org/**");
  await n.page.getByTestId("roles-retry").click();
  await expect(n.page.getByTestId("no-company")).toBeVisible({ timeout: 90_000 });
  // Each page offers only its own way in.
  await expect(n.page.getByTestId("invite-open")).toBeVisible();
  await expect(n.page.getByTestId("create-start").or(n.page.getByTestId("find-company"))).toHaveCount(0);
  await n.page.getByRole("link", { name: "Employer" }).click();
  await expect(n.page.getByTestId("create-start")).toBeVisible();
  await expect(n.page.getByTestId("find-company")).toBeVisible();
  await expect(n.page.getByTestId("invite-open")).toHaveCount(0);
  await n.ctx.close();
});

test("auditor: no wallet needed; a wrong password and a key of another company are refused", async ({ page }) => {
  await page.goto("/auditor");
  const text = await writeAccessFile({ network: D.network.passphrase, ...OFFICIAL, token: D.contracts.token, company: "Official", auditorId: 1, auditorKey: randomBytes(31).toString("hex"), records: [] }, "a long password");
  await page.getByTestId("access-file").setInputFiles({ name: "access.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await page.getByTestId("access-open-password").fill("another password");
  await page.getByTestId("access-read").click();
  await expect(page.getByTestId("access-refused")).toContainText("The password is wrong, or the file was changed.");
  await page.getByTestId("access-open-password").fill("a long password");
  await page.getByTestId("access-read").click();
  await expect(page.getByTestId("access-refused")).toContainText("not this company's auditor key", { timeout: 60_000 });
  await expect(page.getByTestId("audit-month")).toHaveCount(0);
});

test("demo: starts without a wallet, says Demo, continues after a reload, and stays out of the wallet area", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("demo").click();
  await expect(page.getByTestId("demo-label")).toBeVisible();
  await page.getByTestId("start-go").click();
  await expect(page.getByTestId("company-name")).toBeVisible({ timeout: 120_000 });
  await page.reload();
  await expect(page.getByTestId("company-name")).toBeVisible();
  await page.goto("/employer");
  await expect(page.getByTestId("guest-panel")).toBeVisible();
  await expect(page.getByTestId("demo-label")).toHaveCount(0);
  await page.goBack();
  await expect(page.getByTestId("company-name")).toBeVisible();
  // The demo payroll goes on from an old link.
  await page.goto("/payroll");
  await expect(page.getByTestId("company-name")).toBeVisible();
});
