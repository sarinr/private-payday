// The full temporary-account payroll in the browser, on testnet: start →
// company → workers join → offers → each worker signs (Viewing as) → lock →
// prepare payday (armed) → reload → pay the team → paid. Then the auditor,
// a private send from Worker 1 to Worker 2, a withdrawal, a salary proof,
// the Activity links, the public check, and no salary or key leaks.
import type { Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { expect, test } from "./fixtures.ts";

const SALARIES = ["3217.40", "4109.90", "5003.70"];
const units = (s: string) => {
  const [w, f] = s.split(".");
  return (BigInt(w!) * 10_000_000n + BigInt((f! + "0000000").slice(0, 7))).toString();
};

async function axe(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(r.violations.map((v) => `${where}: ${v.id} ${v.nodes[0]?.target.join(" ")}`)).toEqual([]);
}

/** With SHOTS_DIR set, saves a full-page screenshot of each screen for the design comparison. */
async function shot(page: Page, name: string, project: string) {
  if (!process.env.SHOTS_DIR) return;
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}-${project}.png`, fullPage: true });
}

async function viewAs(page: Page, key: string) {
  await page.getByTestId("viewing-as").click();
  await page.getByTestId(`viewing-as-${key}`).click();
}

test.describe.configure({ mode: "serial" });

// On failure, print what the page said (errors and progress lines), for the log.
test.afterEach(async ({ page }, info) => {
  if (info.status !== info.expectedStatus) console.log(`PAGE TEXT AT FAILURE:\n${(await page.locator("main").innerText().catch(() => "")).slice(0, 2000)}`);
});

/** Reloads after a withdrawal or send is signed (its pending record exists), `after` ms later, before the page sees the result. */
async function reloadWhenSigned(page: Page, after = 0) {
  await page.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith("payday.pending.v1.")), null, { timeout: 300_000, polling: 50 });
  if (after) await page.waitForTimeout(after);
  await page.reload();
}

test("temporary-account payroll from start to paid, with no leaks", async ({ page, layout }, info) => {
  test.skip(!["chrome", "phone-chrome", ...(process.env.PAYROLL_BROWSERS ?? "").split(",")].includes(info.project.name), "the full payroll runs in Chrome desktop and phone (PAYROLL_BROWSERS adds more)");
  test.setTimeout(2_700_000);
  const t0 = Date.now();
  const mark = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);
  const consoleText: string[] = [];
  const urls: string[] = [];
  page.on("console", (m) => consoleText.push(m.text()));
  page.on("pageerror", (e) => consoleText.push(String(e)));
  page.on("request", (r) => urls.push(r.url()));
  page.on("framenavigated", (f) => urls.push(f.url()));

  await page.goto("/payroll");
  await expect(page.getByTestId("start-go")).toBeVisible();
  await layout.check("load payroll start");
  await page.getByTestId("acct-temp").click();
  await layout.mark();
  await page.getByTestId("start-go").click();
  await expect(page.getByTestId("company-name")).toBeVisible({ timeout: 180_000 });
  await layout.check("press Make temporary accounts");
  await axe(page, "company");
  await shot(page, "start-company", info.project.name);
  mark("company form");
  await layout.mark();
  await page.getByTestId("create-company").click();
  for (let i = 0; i < 3; i++) await expect(page.getByTestId(`salary-${i}`)).toBeVisible({ timeout: 600_000 });
  await layout.check("press Create company");
  mark("workers joined");
  for (let i = 0; i < 3; i++) await page.getByTestId(`salary-${i}`).fill(SALARIES[i]!);
  await axe(page, "team");
  await shot(page, "team", info.project.name);
  await layout.mark();
  await page.getByTestId("send-offers").click();
  await expect(page.getByTestId("switch-hint")).toBeVisible({ timeout: 180_000 });
  await layout.check("press Send offers");

  mark("offers sent");
  for (let i = 0; i < 3; i++) {
    await viewAs(page, `worker${i + 1}`);
    await expect(page.getByTestId("offer")).toBeVisible({ timeout: 120_000 });
    await expect(page.getByTestId("salary")).toHaveText(Number(SALARIES[i]).toLocaleString("en-US", { minimumFractionDigits: 2 }));
    if (i === 0) {
      await axe(page, "offer");
      await shot(page, "offer", info.project.name);
    }
    await layout.mark();
    await page.getByTestId("sign-offer").click();
    await expect(page.getByTestId("offer")).toHaveCount(0, { timeout: 180_000 });
    await layout.check(`press Sign (worker ${i + 1})`);
  }
  mark("signed");
  await viewAs(page, "employer");
  await expect(page.getByTestId("money")).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText("Locking also prepares payday at once.")).toBeVisible();
  await axe(page, "money");
  await shot(page, "money", info.project.name);
  mark("money");
  await layout.mark();
  await page.getByTestId("lock").click();
  await expect(page.getByTestId("payday")).toBeVisible({ timeout: 300_000 });
  await layout.check("press Lock (month opened, payday preparing)");
  mark("preparing");
  // Reload while preparing, uploading or checking: the page continues where the chain is.
  await page.waitForTimeout(8_000);
  await page.reload();
  await expect(page.getByTestId("payday-set")).toBeVisible({ timeout: 600_000 });
  mark("payday set");
  await expect(page.getByText("You can go offline.")).toBeVisible();
  await axe(page, "payday");
  await shot(page, "payday", info.project.name);
  await page.getByTestId("agent-link").click();
  await expect(page.getByTestId("mcp-command")).toHaveText("claude mcp add private-payday -- pnpm --silent mcp");
  await shot(page, "agent", info.project.name);
  await page.getByRole("button", { name: "Back to payday" }).click();
  await expect(page.getByTestId("pay-team")).toBeEnabled({ timeout: 420_000 });
  mark("payday open");
  await layout.mark();
  await page.getByTestId("pay-team").click();
  await expect(page.getByTestId("paid")).toBeVisible({ timeout: 300_000 });
  await layout.check("press Pay the team");
  await axe(page, "paid");
  await shot(page, "paid", info.project.name);
  mark("paid");

  // Activity: every row links to Stellar Expert. It opens as a drawer over the page.
  await layout.mark();
  await page.getByTestId("activity-toggle").click();
  const links = page.getByTestId("activity-link");
  await expect(links.first()).toBeVisible();
  await shot(page, "activity", info.project.name);
  await layout.check("press Activity");
  expect(await links.count()).toBeGreaterThanOrEqual(8);
  for (const href of await links.evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href))) expect(href).toMatch(/^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}$/);
  await page.keyboard.press("Escape");

  // Auditor: every salary.
  await layout.mark();
  await viewAs(page, "auditor");
  const auditor = page.getByTestId("auditor");
  await expect(auditor.getByRole("row")).toHaveCount(5, { timeout: 120_000 });
  for (const s of SALARIES) await expect(auditor).toContainText(Number(s).toLocaleString("en-US", { minimumFractionDigits: 2 }));
  await layout.check("auditor view");
  await shot(page, "auditor", info.project.name);
  await layout.mark();

  // Worker 1 sends privately to Worker 2, with a reload right after signing: sent once.
  await viewAs(page, "worker1");
  await expect(page.getByTestId("balance")).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("pay-month").first()).toHaveText(/\w+ \d{4}/);
  await layout.check("worker 1 my pay");
  await shot(page, "my-pay", info.project.name);
  await page.getByTestId("send-open").click();
  await expect(page.getByText("The amount is hidden. The two addresses and the time are public.")).toBeVisible();
  await page.getByRole("button", { name: "Worker 2" }).click();
  await page.getByTestId("send-amount").fill("100");
  mark("sending privately");
  await page.getByTestId("send-confirm").click();
  // Reload 1.5 s after signing: the transaction is on its way; the page finds it went through.
  await reloadWhenSigned(page, 1_500);
  await expect(page.getByText("Your private send went through.")).toBeVisible({ timeout: 200_000 });
  await page.getByTestId("close-error").click();
  await expect(page.getByTestId("balance")).toContainText(Number(Number(SALARIES[0]) - 100).toLocaleString("en-US", { minimumFractionDigits: 2 }), { timeout: 120_000 });

  // Worker 2 withdraws, with a reload right after signing: withdrawn once.
  await viewAs(page, "worker2");
  await expect(page.getByTestId("balance")).toContainText("4,209.90", { timeout: 120_000 });
  await page.getByTestId("withdraw-open").click();
  await page.getByTestId("withdraw-amount").fill("50");
  mark("withdrawing");
  await page.getByTestId("withdraw-confirm").click();
  // Reload the moment it is signed, before it can be sent: the page waits for its deadline, says so, and nothing is sent twice.
  await reloadWhenSigned(page);
  const through = page.getByText("Your withdrawal went through.");
  const notSent = page.getByText("Your earlier withdrawal did not go through. Nothing was sent.");
  await expect(through.or(notSent)).toBeVisible({ timeout: 200_000 });
  if (await notSent.isVisible()) {
    await page.getByTestId("close-error").click();
    await expect(page.getByTestId("balance")).toContainText("4,209.90");
    await page.getByTestId("withdraw-open").click();
    await page.getByTestId("withdraw-amount").fill("50");
    await page.getByTestId("withdraw-confirm").click();
  }
  await expect(page.getByTestId("balance")).toContainText("4,159.90", { timeout: 300_000 });
  // Salary proof file.
  await page.getByTestId("prove-salary").click();
  await expect(page.getByTestId("proof-warning")).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("proof-download").click()]);
  const proof = JSON.parse(readFileSync((await dl.path())!, "utf8"));
  expect(proof.v).toBe(units(SALARIES[1]!));

  // The next month: the team and the signed salaries carry over; prepared payday again; this time the employer goes offline.
  await page.keyboard.press("Escape");
  await viewAs(page, "employer");
  await expect(page.getByTestId("paid")).toBeVisible({ timeout: 120_000 });
  await page.getByTestId("next-month").click();
  await expect(page.getByTestId("money")).toBeVisible({ timeout: 120_000 });
  mark("second month");
  await page.getByTestId("lock").click();
  await expect(page.getByTestId("payday-set")).toBeVisible({ timeout: 600_000 });
  await page.getByTestId("go-offline").click();
  await expect(page.getByTestId("offline")).toBeVisible();
  await expect(page.getByTestId("pay-team")).toBeEnabled({ timeout: 420_000 });
  await page.getByTestId("pay-team").click();
  await expect(page.getByTestId("paid")).toBeVisible({ timeout: 300_000 });
  mark("second month paid");
  await viewAs(page, "worker1");
  await expect(page.getByTestId("pay-row-received")).toHaveCount(2, { timeout: 180_000 });

  // The public check of both months: VERIFIED, 7 of 7 checks.
  const book = await page.evaluate(() => JSON.parse(sessionStorage.getItem("payday.book.v2") ?? "{}") as { company?: { vault: string }; months?: number[] });
  expect(book.months?.length).toBe(2);
  for (const m of book.months!) {
    await page.goto(`/verify/${book.company!.vault}/${m}`);
    await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 180_000 });
    await expect(page.getByTestId("checks").locator("li.ok")).toHaveCount(7);
    console.log(`CHECK LINK ${info.project.name}: /verify/${book.company!.vault}/${m}`);
  }

  // No salary, in any form, in the console or a URL; none on the public page.
  const forms = SALARIES.flatMap((s) => [units(s), s, Number(s).toLocaleString("en-US", { minimumFractionDigits: 2 })]);
  const logged = consoleText.join("\n");
  const visited = urls.join("\n");
  for (const f of forms) {
    expect(logged, `console contains ${f}`).not.toContain(f);
    expect(visited, `a URL contains ${f}`).not.toContain(f);
  }
  const publicText = await page.locator("body").innerText();
  for (const s of SALARIES) expect(publicText).not.toContain(Number(s).toLocaleString("en-US", { minimumFractionDigits: 2 }));
  const secrets = await page.evaluate(() => JSON.stringify(sessionStorage));
  const keys = [...secrets.matchAll(/"secret":"(S[A-Z0-9]{55})"/g)].map((m) => m[1]!);
  for (const k of keys) {
    expect(consoleText.join("\n")).not.toContain(k);
    expect(urls.join("\n")).not.toContain(k);
  }
});

test("get paid with a temporary account: a demo company hires you, pays you, you withdraw; reloads at each step", async ({ page, layout }, info) => {
  test.skip(!["chrome", "phone-chrome", ...(process.env.PAYROLL_BROWSERS ?? "").split(",")].includes(info.project.name), "runs in Chrome desktop and phone (PAYROLL_BROWSERS adds more)");
  test.setTimeout(1_800_000);
  const t0 = Date.now();
  const mark = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);
  await page.goto("/payroll");
  await page.getByTestId("task-paid").click();
  await page.getByTestId("acct-temp").click();
  await layout.mark();
  await page.getByTestId("start-go").click();
  await expect(page.getByTestId("get-paid-go")).toBeVisible();
  await layout.check("press Start (get paid)");
  await page.getByTestId("get-paid-go").click();
  await expect(page.getByTestId("demo-company")).toBeVisible({ timeout: 300_000 });
  mark("demo company exists");
  await page.reload();
  await expect(page.getByTestId("offer")).toBeVisible({ timeout: 600_000 });
  await expect(page.getByTestId("salary")).toHaveText("3,150.00");
  mark("offer");
  await page.reload();
  await expect(page.getByTestId("offer")).toBeVisible({ timeout: 120_000 });
  await shot(page, "get-paid-offer", info.project.name);
  await layout.mark();
  await page.getByTestId("sign-offer").click();
  await expect(page.getByTestId("my-pay")).toBeVisible({ timeout: 180_000 });
  await layout.check("press Sign (get paid)");
  mark("signed");
  await page.waitForTimeout(10_000);
  await page.reload();
  await expect(page.getByTestId("balance")).toContainText("3,150.00", { timeout: 900_000 });
  mark("paid");
  await shot(page, "get-paid-pay", info.project.name);
  await page.getByTestId("withdraw-open").click();
  await page.getByTestId("withdraw-amount").fill("150");
  await page.getByTestId("withdraw-confirm").click();
  await expect(page.getByTestId("balance")).toContainText("3,000.00", { timeout: 300_000 });
  mark("withdrawn");
});
