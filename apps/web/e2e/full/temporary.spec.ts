// The demo on testnet, with temporary accounts. One full payroll: offers, prepared payday with a reload in the
// middle, the auditor view, withdrawal, salary proof, the public check, and no salary or key in logs or URLs.
// Then "Get paid" by a demo company.
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { expect, test } from "../fixtures.ts";
import { expectOrError } from "../wallet.ts";

const SALARIES = ["3217.40", "4109.90", "5003.70"];
const units = (s: string) => {
  const [w, f] = s.split(".");
  return (BigInt(w!) * 10_000_000n + BigInt((f! + "0000000").slice(0, 7))).toString();
};
const shown = (s: string) => Number(s).toLocaleString("en-US", { minimumFractionDigits: 2 });

async function viewAs(page: Page, key: string) {
  await page.getByTestId("viewing-as").click();
  await page.getByTestId(`viewing-as-${key}`).click();
}

// On failure, print what the page said.
test.afterEach(async ({ page }, info) => {
  if (info.status !== info.expectedStatus) console.log(`PAGE TEXT AT FAILURE:\n${(await page.locator("main").innerText().catch(() => "")).slice(0, 2000)}`);
});

test("a payroll with temporary accounts, from start to checked, with no leaks", async ({ page }) => {
  test.setTimeout(1_800_000);
  const t0 = Date.now();
  const mark = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);
  const consoleText: string[] = [];
  const urls: string[] = [];
  page.on("console", (m) => consoleText.push(m.text()));
  page.on("pageerror", (e) => consoleText.push(String(e)));
  page.on("request", (r) => urls.push(r.url()));
  page.on("framenavigated", (f) => urls.push(f.url()));

  await page.goto("/demo");
  await page.getByTestId("start-go").click();
  await expect(page.getByTestId("company-name")).toBeVisible({ timeout: 180_000 });
  await page.getByTestId("create-company").click();
  for (let i = 0; i < 3; i++) await expect(page.getByTestId(`salary-${i}`)).toBeVisible({ timeout: 600_000 });
  mark("workers joined");
  for (let i = 0; i < 3; i++) await page.getByTestId(`salary-${i}`).fill(SALARIES[i]!);
  await page.getByTestId("send-offers").click();
  await expect(page.getByTestId("switch-hint")).toBeVisible({ timeout: 180_000 });
  for (let i = 0; i < 3; i++) {
    await viewAs(page, `worker${i + 1}`);
    await expect(page.getByTestId("salary")).toHaveText(shown(SALARIES[i]!), { timeout: 120_000 });
    await page.getByTestId("sign-offer").click();
    await expect(page.getByTestId("offer")).toHaveCount(0, { timeout: 180_000 });
  }
  mark("signed");
  await viewAs(page, "employer");
  await page.getByTestId("lock").click();
  await expectOrError(page, "payday", 300_000);
  // Reload while preparing, uploading or checking: the page continues where the chain is.
  await page.waitForTimeout(8_000);
  await page.reload();
  await expectOrError(page, "payday-set", 600_000);
  await expect(page.getByTestId("demo-again")).toHaveCount(0);
  await page.getByTestId("go-offline").click();
  await expect(page.getByTestId("offline")).toBeVisible();
  await expect(page.getByTestId("pay-team")).toBeEnabled({ timeout: 420_000 });
  await page.getByTestId("pay-team").click();
  await expectOrError(page, "paid", 300_000);
  await expect(page.getByTestId("demo-again")).toBeVisible();
  mark("paid");

  await viewAs(page, "auditor");
  const auditor = page.getByTestId("auditor");
  await expect(auditor.getByRole("row")).toHaveCount(5, { timeout: 120_000 });
  for (const s of SALARIES) await expect(auditor).toContainText(shown(s));

  await viewAs(page, "worker2");
  await expect(page.getByTestId("balance")).toContainText("4,109.90", { timeout: 120_000 });
  await page.getByTestId("prove-salary").click();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("proof-download").click()]);
  const proofFile = (await dl.path())!;
  expect(JSON.parse(readFileSync(proofFile, "utf8")).v).toBe(units(SALARIES[1]!));
  await page.getByTestId("withdraw-open").click();
  await page.getByTestId("withdraw-amount").fill("50");
  await page.getByTestId("withdraw-confirm").click();
  await expect(page.getByTestId("balance")).toContainText("4,059.90", { timeout: 300_000 });
  mark("withdrawn");

  const book = await page.evaluate(() => JSON.parse(sessionStorage.getItem("payday.book.v2") ?? "{}") as { company: { vault: string }; period: number });
  const keys = [...(await page.evaluate(() => JSON.stringify(sessionStorage))).matchAll(/"secret":"(S[A-Z0-9]{55})"/g)].map((m) => m[1]!);
  await page.goto(`/verify/${book.company.vault}/${book.period}`);
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 180_000 });
  await expect(page.getByTestId("checks").locator("li.ok")).toHaveCount(7);
  const publicText = await page.locator("body").innerText();
  await page.goto("/proof");
  await page.getByTestId("proof-file").setInputFiles(proofFile);
  await expect(page.getByTestId("proof-result")).toHaveAttribute("data-result", "PAID", { timeout: 90_000 });

  // No salary, in any form, and no key in the console or a URL; no salary on the public page.
  const said = `${consoleText.join("\n")}\n${urls.join("\n")}`;
  for (const f of [...SALARIES.flatMap((s) => [units(s), s, shown(s)]), ...keys]) expect(said).not.toContain(f);
  for (const s of SALARIES) expect(publicText).not.toContain(shown(s));
});

test("get paid by a demo company with a temporary account, with a reload, a withdrawal and a new demo", async ({ page }) => {
  test.setTimeout(1_200_000);
  await page.goto("/demo");
  await page.getByTestId("task-paid").click();
  await page.getByTestId("start-go").click();
  await page.getByTestId("get-paid-go").click();
  await expectOrError(page, "offer", 600_000);
  await expect(page.getByTestId("salary")).toHaveText("3,150.00");
  await page.getByTestId("sign-offer").click();
  await expectOrError(page, "my-pay", 180_000);
  await page.reload();
  // A running demo can't be cleared.
  await expect(page.getByTestId("my-pay")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("demo-again")).toHaveCount(0);
  await expect(page.getByTestId("balance")).toContainText("3,150.00", { timeout: 900_000 });
  await page.getByTestId("withdraw-open").click();
  await page.getByTestId("withdraw-amount").fill("150");
  await page.getByTestId("withdraw-confirm").click();
  await expect(page.getByTestId("balance")).toContainText("3,000.00", { timeout: 300_000 });
  await page.getByTestId("demo-again").click();
  await expect(page.getByTestId("start-go")).toBeVisible();
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => /book|visitor|keep/.test(k)))).toEqual([]);
});
