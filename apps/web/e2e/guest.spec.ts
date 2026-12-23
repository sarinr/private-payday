// End to end in the browser: guest wallets → company → offers → workers
// accept → open → fund → pay everyone (with a reload in the middle) → the
// run's public verify page says VERIFIED. Then: known test salaries and keys
// must not appear in the console, in any URL, or on public pages.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// Distinctive test salaries, so a leak cannot be a coincidence.
const SALARIES = ["3217.4", "4109.9", "5003.7"];
const SALARY_FORMS = (s: string) => {
  const [w, f] = s.split(".");
  const units = (BigInt(w!) * 10_000_000n + BigInt((f! + "0000000").slice(0, 7))).toString();
  return [s, units, `${Number(w).toLocaleString("en-US")}.${f}`];
};

test.describe.configure({ mode: "serial" });

test("guest payroll from company creation to VERIFIED, with no leaks", async ({ page, browserName }, info) => {
  test.skip(!["chrome", ...(process.env.GUEST_BROWSERS ?? "").split(",")].includes(info.project.name), "the full payroll runs in Chrome (GUEST_BROWSERS adds more)");
  test.setTimeout(900_000);

  const consoleText: string[] = [];
  const urls: string[] = [];
  page.on("console", (m) => consoleText.push(m.text()));
  page.on("pageerror", (e) => consoleText.push(String(e)));
  page.on("request", (r) => urls.push(r.url()));
  page.on("framenavigated", (f) => urls.push(f.url()));

  await page.goto("/guest");
  await page.getByTestId("create-guests").click();
  await expect(page.getByTestId("roles")).toBeVisible({ timeout: 300_000 });
  await expect(page.getByTestId("busy")).toHaveCount(0, { timeout: 300_000 });

  // Employer: company.
  await page.getByTestId("create-company").click();
  await expect(page.getByTestId("download-backup")).toBeVisible({ timeout: 180_000 });

  // Funding must wait for the backup; download it.
  const dl = page.waitForEvent("download");
  await page.getByTestId("download-backup").click();
  expect((await dl).suggestedFilename()).toMatch(/^payday-backup-.*\.json$/);

  // Offers.
  for (let i = 0; i < 3; i++) {
    await page.getByTestId(`salary-${i}`).fill(SALARIES[i]!);
    await page.getByTestId(`offer-${i}`).click();
    await expect(page.getByTestId(`offer-${i}`)).toHaveCount(0, { timeout: 120_000 });
  }

  // Each worker opens the sealed terms, sees the exact salary, accepts.
  for (let i = 0; i < 3; i++) {
    await page.getByTestId(`role-worker-${i}`).click();
    const panel = page.getByTestId(`worker-${i}`);
    await expect(panel.getByTestId("salary")).toHaveText(`${SALARY_FORMS(SALARIES[i]!)[2]} PTD`, { timeout: 60_000 });
    await panel.getByRole("button", { name: "Accept" }).click();
    await expect(panel.getByText("Status: accepted")).toBeVisible({ timeout: 120_000 });
  }

  // Employer: open, fund.
  await page.getByTestId("role-employer").click();
  await page.getByTestId("refresh").click();
  await expect(page.getByTestId("open-run")).toContainText("3 accepted", { timeout: 60_000 });
  await page.getByTestId("open-run").click();
  await expect(page.getByTestId("fund-run")).toBeVisible({ timeout: 120_000 });
  await page.getByTestId("fund-run").click();
  await expect(page.getByTestId("pay-everyone")).toBeVisible({ timeout: 180_000 });

  // Pay everyone; reload after the first payment; continue from the first unpaid worker.
  await page.getByTestId("pay-everyone").click();
  await expect(page.getByTestId("pay-progress").getByText(/: paid/)).toHaveCount(1, { timeout: 180_000 });
  await page.reload();
  await page.getByTestId("role-employer").click();
  await expect(page.getByTestId("pay-everyone")).toBeVisible({ timeout: 60_000 });
  // The roster loads from chain after the reload; then the unpaid count shows.
  await expect(page.getByTestId("pay-everyone")).toHaveText(/\((1|2) unpaid\)/, { timeout: 60_000 });
  await page.getByTestId("pay-everyone").click();
  await expect(page.getByTestId("verify-link")).toBeVisible({ timeout: 300_000 });

  // Worker 1 sees the payment, and it matches the balance on chain.
  await page.getByTestId("role-worker-0").click();
  await expect(page.getByTestId("balance")).toContainText(`${SALARY_FORMS(SALARIES[0]!)[2]} PTD (matches your confidential balance on chain)`, { timeout: 90_000 });

  // Auditor: amounts per payment, sum equals the run total.
  await page.getByTestId("role-auditor").click();
  await page.getByTestId("audit").click();
  await expect(page.getByTestId("audit-total")).toContainText("they match", { timeout: 90_000 });
  const csv = page.waitForEvent("download");
  await page.getByTestId("export-csv").click();
  expect((await csv).suggestedFilename()).toMatch(/\.csv$/);

  // Secrets this test knows: guest keys and roots, the vault root, the auditor key.
  const secrets: string[] = await page.evaluate(() => {
    const w = JSON.parse(sessionStorage.getItem("payday.guest.v1")!);
    return [w.employer.secret, ...w.workers.flatMap((x: { secret: string; root: string }) => [x.secret, x.root]), w.company.vaultRoot, w.company.auditorSecret,
      ...w.company.agreements.map((a: { rA: string }) => a.rA)];
  });

  // The public verify page.
  await page.getByTestId("role-employer").click();
  await page.getByTestId("verify-link").click();
  await expect(page.getByTestId("result")).toHaveText(/VERIFIED/, { timeout: 120_000 });
  await expect(page.locator(".checks li.ok")).toHaveCount(7);
  const publicText = await publicPagesText(page);

  const needles = [...SALARIES.flatMap(SALARY_FORMS), ...secrets];
  const haystacks = { console: consoleText.join("\n"), urls: urls.join("\n"), "public pages": publicText };
  for (const [where, text] of Object.entries(haystacks)) {
    for (const n of needles) expect(text.includes(n), `${where} must not contain ${n.slice(0, 6)}…`).toBe(false);
  }
  console.log(`checked ${needles.length} secrets and salary forms against ${consoleText.length} console lines, ${urls.length} URLs and the public pages (${browserName})`);
});

/** Text and HTML of the public pages: the current verify page, the home page and How it works. */
async function publicPagesText(page: Page): Promise<string> {
  const parts = [await page.content()];
  for (const path of ["/", "/how"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    parts.push(await page.content());
  }
  return parts.join("\n");
}
