// Public pages: the live payroll on Home, the Check page and its seven checks.
import { readFileSync } from "node:fs";
import { expect, test } from "./fixtures.ts";

const RUN = (JSON.parse(readFileSync(new URL("../../../deployments/testnet-demo-v02.json", import.meta.url), "utf8")) as { official_run: { vault: string; period: number } }).official_run;
const OFFICIAL = `/verify/${RUN.vault}/${RUN.period}`;

test("home shows the live payroll, verified in the browser", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Pay your team in stablecoins. Keep salaries private." })).toBeVisible();
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 });
  await expect(page.locator(".card table.t tbody tr")).toHaveCount(5);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  expect(errors).toEqual([]);
});

test("the check page lists seven checks, links, and a command for a fresh clone", async ({ page }) => {
  await page.goto(OFFICIAL);
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 });
  await expect(page.getByTestId("checks").locator("li")).toHaveCount(7);
  await expect(page.getByTestId("checks").locator("li.ok")).toHaveCount(7);
  await expect(page.getByRole("heading", { name: "7 of 7 checks passed" })).toBeVisible();
  await expect(page.getByTestId("verify-command")).toContainText(`pnpm verify ${RUN.vault} ${RUN.period}`);
  await expect(page.getByTestId("verify-command")).toContainText("git clone https://github.com/sarinr/private-payday");
  for (const href of await page.locator("table.t a").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href))) expect(href).toMatch(/^https:\/\/stellar\.expert\/explorer\/testnet\/(account|tx|contract)\//);
  await page.reload();
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 });
});

test("the check page takes a vault address", async ({ page }) => {
  await page.goto("/check");
  await page.getByTestId("check-input").fill("not a vault");
  await page.getByTestId("check-go").click();
  await expect(page.locator("#target-err")).toBeVisible();
  await page.getByTestId("check-input").fill("https://private-payday.pages.dev" + OFFICIAL);
  await page.getByTestId("check-go").click();
  await expect(page).toHaveURL(new RegExp(`${OFFICIAL}$`));
});

test("the underpay target run shows as not finished", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "The payroll it targets" }).click();
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "INCOMPLETE", { timeout: 120_000 });
  await expect(page.getByTestId("checks").locator("li.wait")).not.toHaveCount(0);
});

test("a month with no run says so, without failed checks", async ({ page }) => {
  await page.goto("/verify/CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS/202601");
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "NO_RUN", { timeout: 120_000 });
  await expect(page.getByTestId("checks").locator("li.bad")).toHaveCount(0);
});

test("the site's text: the short footer, no Limits section, no forbidden words", async ({ page }) => {
  for (const path of ["/", "/how", "/how#limits", "/payroll", "/check"]) {
    await page.goto(path);
    await expect(page.locator("footer p").first()).toHaveText("Test money only. Unaudited code.");
    await expect(page.locator("footer")).not.toContainText("Limits");
    const text = (await page.locator("body").innerText()).toLowerCase();
    for (const w of ["zero-knowledge", "fully private", "anonymous"]) expect(text, `${path} says "${w}"`).not.toContain(w);
  }
  await page.goto("/how#limits");
  await expect(page.getByRole("heading", { name: "How it works" })).toBeVisible();
  await expect(page.locator("#limits")).toHaveCount(0);
});

test("when Stellar RPC cannot be reached: could not check, and seven checks still listed", async ({ page }, info) => {
  test.skip(info.project.name !== "chrome", "checked once, in Chromium");
  await page.route("https://soroban-testnet.stellar.org/**", (r) => r.abort());
  await page.goto(OFFICIAL);
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "COULD_NOT_CHECK", { timeout: 120_000 });
  await expect(page.getByTestId("checks").locator("li.skip")).toHaveCount(7);
});

// The official Circle run, then the earlier deployment's (an old link).
for (const vault of ["CD76L4SNM33UPUO7WRZ2GATW2S4LJGZ4QX6ZN5DOPDROWEVJ32XPA44F", "CAZDRR62K5EOO2WM5GOYDZZLMAESP5WSGYTELDLKVGEAZPKQQHIKIC4G"]) {
  test(`both Circle testnet USDC months verify in USDC: ${vault.slice(0, 8)}`, async ({ page }) => {
    await page.goto(`/verify/${vault}/202612`);
    await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 });
    await expect(page.getByTestId("total")).toContainText("10.00 USDC");
    await page.goto(`/verify/${vault}/202701`);
    await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 });
    await expect(page.getByTestId("total")).toContainText("8.75 USDC");
  });
}

test("a vault from the earliest factory gets a clear failed result, not a crash", async ({ page }) => {
  await page.goto("/verify/CDAR3XPM7XDU6GWQYZVGPN5MNYE2YNTKYVJZPFJ2UOVPQ472ODIH3MR3/202612");
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "FAILED", { timeout: 120_000 });
  await expect(page.locator("body")).toContainText("not created by this project's current factory");
});
