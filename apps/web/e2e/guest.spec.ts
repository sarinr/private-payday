// End to end in the browser: guest wallets → company → offers → workers
// accept → open → fund → pay everyone (with a reload in the middle) → the
// run's public verify page says VERIFIED. Then: known test salaries and keys
// must not appear in the console, in any URL, or on public pages.
import type { Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { expect, test } from "./fixtures.ts";

async function noAxeViolations(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(r.violations.map((v) => `${where}: ${v.id} ${v.nodes[0]?.target.join(" ")}`)).toEqual([]);
}

// Distinctive test salaries, so a leak cannot be a coincidence.
const SALARIES = ["3217.4", "4109.9", "5003.7"];
const SALARY_FORMS = (s: string) => {
  const [w, f] = s.split(".");
  const units = (BigInt(w!) * 10_000_000n + BigInt((f! + "0000000").slice(0, 7))).toString();
  return [s, units, `${Number(w).toLocaleString("en-US")}.${f}`];
};

test.describe.configure({ mode: "serial" });

test("guest payroll from company creation to VERIFIED, with no leaks", async ({ page, browser, browserName }, info) => {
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

  await noAxeViolations(page, "employer offers");

  // Each worker opens the sealed terms, sees the exact salary, accepts.
  // Worker 1 leaves the tab while accepting: the action and its progress stay.
  for (let i = 0; i < 3; i++) {
    await page.getByTestId(`role-worker-${i}`).click();
    const panel = page.getByTestId(`worker-${i}`);
    await expect(panel.getByTestId("salary")).toHaveText(`${SALARY_FORMS(SALARIES[i]!)[2]} PTD`, { timeout: 60_000 });
    await panel.getByRole("button", { name: "Accept" }).click();
    if (i === 0) {
      await page.getByTestId("role-employer").click();
      await expect(page.getByTestId("employer").getByTestId("busy")).toHaveCount(0);
      await page.getByTestId("role-worker-1").click();
      await expect(page.getByTestId("worker-1").getByTestId("busy")).toHaveCount(0);
      await page.getByTestId("role-worker-0").click();
      await expect(panel.getByTestId("busy").or(panel.getByText("Status: accepted"))).toBeVisible();
      if (await panel.getByTestId("busy").isVisible()) await expect(panel.getByRole("button", { name: "Accept" })).toBeDisabled();
    }
    await expect(panel.getByText("Status: accepted")).toBeVisible({ timeout: 120_000 });
  }

  // Employer: open, fund.
  // The employer's data refreshed when the workers accepted: no Refresh needed.
  await page.getByTestId("role-employer").click();
  await expect(page.getByTestId("open-run")).toContainText("3 accepted", { timeout: 60_000 });
  await expect(page.getByTestId("next-step")).toHaveText(/^Next: open December|^Next: open [A-Z][a-z]+ \d{4}\.$/);
  await page.getByTestId("open-run").click();
  await expect(page.getByTestId("fund-run")).toBeVisible({ timeout: 120_000 });
  await page.getByTestId("fund-run").click();
  // Leave the tab while funding: the Employer tab shows it is working; back on it, the step is still locked.
  await page.getByTestId("role-worker-2").click();
  await expect(page.getByTestId("live-employer")).toBeVisible();
  await page.getByTestId("role-employer").click();
  await expect(page.getByTestId("employer").getByTestId("busy").or(page.getByTestId("pay-everyone"))).toBeVisible();
  if (await page.getByTestId("fund-run").isVisible()) await expect(page.getByTestId("fund-run")).toBeDisabled();
  await expect(page.getByTestId("pay-everyone")).toBeVisible({ timeout: 180_000 });

  // Pay everyone; leave the tab while paying; reload after the first payment; continue from the first unpaid worker.
  await page.getByTestId("pay-everyone").click();
  await page.getByTestId("role-auditor").click();
  await expect(page.getByTestId("live-employer")).toHaveText(/paying \d of 3/);
  await page.getByTestId("role-employer").click();
  await expect(page.getByTestId("pay-progress")).toBeVisible();
  await expect(page.getByTestId("pay-everyone")).toBeDisabled();
  await expect(page.getByTestId("pay-progress").locator('[data-pay-status="paid"]')).toHaveCount(1, { timeout: 180_000 });
  // The steps list and the Pay button show the same paid count.
  const counts = await page.evaluate(() => [document.querySelector(".steps li:last-child small")?.textContent, document.querySelector('[data-testid="pay-everyone"]')?.textContent].map((t) => /(\d+) of (\d+)/.exec(t ?? "")?.[0]));
  expect(counts[0]).toBeTruthy();
  expect(counts[0]).toBe(counts[1]);
  await page.reload();
  await page.getByTestId("role-employer").click();
  await expect(page.getByTestId("pay-everyone")).toBeVisible({ timeout: 60_000 });
  // The roster loads from chain after the reload; then the unpaid count shows.
  await expect(page.getByTestId("pay-everyone")).toHaveText(/\((1|2) unpaid\)/, { timeout: 60_000 });
  await page.getByTestId("pay-everyone").click();
  await expect(page.getByTestId("verify-link")).toBeVisible({ timeout: 300_000 });

  // Worker 1 sees the payment; the remaining balance matches the one on chain; the next step fits.
  await page.getByTestId("role-worker-0").click();
  const salary0 = `${SALARY_FORMS(SALARIES[0]!)[2]} PTD`;
  await expect(page.getByTestId("received")).toHaveText(salary0, { timeout: 90_000 });
  await expect(page.getByTestId("balance")).toContainText("matches your confidential balance on chain");
  await expect(page.getByTestId("still-hidden")).toHaveText(salary0);
  await expect(page.getByTestId("next-step")).toHaveText("Paid. You can withdraw to your account, or keep the money hidden.");
  await noAxeViolations(page, "worker payslip");

  // "Withdraw all" warns first; cancel it.
  await page.getByTestId("withdraw-all").click();
  await expect(page.getByTestId("withdraw-all-warning")).toContainText(`makes ${salary0} public`);
  await expect(page.getByTestId("withdraw-confirm")).toHaveText(`Withdraw ${salary0}`);
  await page.getByRole("button", { name: "Cancel" }).click();

  // Worker 1 withdraws part of the pay: the amount starts empty and the button disabled.
  await page.getByTestId("withdraw-open").click();
  await expect(page.getByTestId("withdraw-form")).toContainText("becomes public");
  await expect(page.getByTestId("withdraw-amount")).toHaveValue("");
  await expect(page.getByTestId("withdraw-confirm")).toBeDisabled();
  await page.getByTestId("withdraw-amount").fill("1000");
  await expect(page.getByTestId("withdraw-confirm")).toBeEnabled();
  await page.getByTestId("withdraw-confirm").click();
  await expect(page.getByTestId("withdraw-result")).toContainText("Withdrew 1,000 PTD", { timeout: 180_000 });
  await expect(page.getByTestId("withdraw-result").getByRole("link")).toHaveAttribute("href", /\/tx\/[0-9a-f]{64}$/);
  // Received, withdrawn and still hidden come from chain, so they survive a tab switch.
  const left = (Number(SALARIES[0]) - 1000).toLocaleString("en-US");
  await page.getByTestId("role-employer").click();
  await page.getByTestId("role-worker-0").click();
  await expect(page.getByTestId("received")).toHaveText(salary0, { timeout: 90_000 });
  await expect(page.getByTestId("withdrawn")).toHaveText("1,000 PTD");
  await expect(page.getByTestId("still-hidden")).toHaveText(`${left} PTD`);
  await expect(page.getByTestId("withdraw-result")).toContainText("Withdrew 1,000 PTD");

  // Worker 1 proves their salary: a warning first, then a file.
  await page.getByTestId("prove-salary").click();
  await expect(page.getByTestId("proof-warning")).toContainText("Anyone who gets this file can read your salary for this agreement, in every month it covers. You can't take it back.");
  const proofDl = page.waitForEvent("download");
  await page.getByTestId("proof-download").click();
  const proofFile = (await (await proofDl).path())!;
  const proofText = readFileSync(proofFile, "utf8");
  await noAxeViolations(page, "worker after proof");

  // Someone else opens it in a separate browser context: Paid, with the salary.
  const other = await browser.newContext({ baseURL: info.project.use.baseURL });
  const checker = await other.newPage();
  const checkerConsole: string[] = [];
  const checkerUrls: string[] = [];
  checker.on("console", (m) => checkerConsole.push(m.text()));
  checker.on("request", (r) => checkerUrls.push(r.url() + " " + (r.postData() ?? "")));
  checker.on("framenavigated", (f) => checkerUrls.push(f.url()));
  await checker.goto("/proof");
  await checker.getByTestId("proof-file").setInputFiles(proofFile);
  await expect(checker.getByTestId("proof-result")).toHaveAttribute("data-result", "PAID", { timeout: 90_000 });
  await expect(checker.getByTestId("proof-amount")).toHaveText(salary0);
  await expect(checker.getByTestId("proof-result")).toContainText("Guest Co");
  await expect(checker.getByTestId("proof-result")).toContainText(/(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}/);
  await noAxeViolations(checker, "proof check");
  const checkerStorage = await checker.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  // A changed copy does not match.
  const changed = JSON.parse(proofText);
  changed.v = (BigInt(changed.v) + 10n).toString();
  await checker.getByTestId("proof-file").setInputFiles({ name: "changed.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(changed)) });
  await expect(checker.getByTestId("proof-result")).toHaveAttribute("data-result", "MISMATCH", { timeout: 90_000 });
  await expect(checker.getByTestId("proof-result")).toContainText("This proof does not match the payroll");
  await other.close();

  // Auditor: exactly one payment per worker, and the sum equals the run total.
  await page.getByTestId("role-auditor").click();
  await page.getByTestId("audit").click();
  await expect(page.getByTestId("audit-total")).toContainText("Matches the run", { timeout: 90_000 });
  await expect(page.getByTestId("audit-table").locator("tbody tr")).toHaveCount(3);
  const paidTo = await page.getByTestId("audit-table").locator("tbody tr td:first-child").allTextContents();
  expect(new Set(paidTo).size).toBe(3);
  await noAxeViolations(page, "auditor copy");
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
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 });
  await expect(page.locator(".checks li.ok")).toHaveCount(7);
  await expect(page.getByTestId("result")).toContainText("Verified");
  await expect(page.locator("table.workers tbody tr")).toHaveCount(3);
  await expect(page.locator("table.workers tbody td.ok")).toHaveCount(3);
  const publicText = await publicPagesText(page);

  // The proof file holds the salary and r_a by design, but no key.
  const proofRa = BigInt("0x" + JSON.parse(proofText).r_a);
  const isProofRa = (x: string) => /^(0x)?[0-9a-f]+$/i.test(x) && BigInt(x.startsWith("0x") ? x : "0x" + x) === proofRa;
  for (const k of secrets.filter((x) => !isProofRa(x))) {
    expect(proofText.includes(k), `the proof file must not contain a key ${k.slice(0, 6)}…`).toBe(false);
  }
  const needles = [...SALARIES.flatMap(SALARY_FORMS), ...secrets, JSON.parse(proofText).r_a as string];
  const haystacks = {
    console: consoleText.join("\n"),
    urls: urls.join("\n"),
    "public pages": publicText,
    "checker console": checkerConsole.join("\n"),
    "checker URLs and request bodies": checkerUrls.join("\n"),
    "checker storage": checkerStorage,
  };
  for (const [where, text] of Object.entries(haystacks)) {
    for (const n of needles) expect(text.includes(n), `${where} must not contain ${n.slice(0, 6)}…`).toBe(false);
  }
  console.log(`checked ${needles.length} secrets and salary forms against ${consoleText.length} console lines, ${urls.length} URLs and the public pages (${browserName})`);
  console.log(`prover restarts: ${consoleText.filter((t) => t.startsWith("prover worker restarted")).length}`);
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
