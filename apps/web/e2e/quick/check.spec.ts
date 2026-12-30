// The public check: the official run live, a month with no run, and RPC out of reach.
import { readFileSync } from "node:fs";
import { expect, test } from "../fixtures.ts";

const RUN = (JSON.parse(readFileSync(new URL("../../../../deployments/testnet-demo-v02.json", import.meta.url), "utf8")) as { official_run: { vault: string; period: number } }).official_run;
const OFFICIAL = `/verify/${RUN.vault}/${RUN.period}`;

test("home and the check page verify the official run, seven of seven, with no console errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/");
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 });
  await page.getByRole("link", { name: "Check this one" }).click();
  await expect(page).toHaveURL(new RegExp(`${OFFICIAL}$`));
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 });
  await expect(page.getByTestId("checks").locator("li.ok")).toHaveCount(7);
  await expect(page.getByTestId("verify-command")).toContainText(`pnpm verify ${RUN.vault} ${RUN.period}`);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  expect(errors).toEqual([]);
});

test("the check page refuses a bad address and says when a month has no run", async ({ page }) => {
  await page.goto("/check");
  await page.getByTestId("check-input").fill("not a vault");
  await page.getByTestId("check-go").click();
  await expect(page.locator("#target-err")).toBeVisible();
  await page.getByTestId("check-input").fill("CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS/202601");
  await page.getByTestId("check-go").click();
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "NO_RUN", { timeout: 120_000 });
  await expect(page.getByTestId("checks").locator("li.bad")).toHaveCount(0);
});

test("when Stellar RPC cannot be reached: could not check, never failed", async ({ page }) => {
  await page.route("https://soroban-testnet.stellar.org/**", (r) => r.abort());
  await page.goto(OFFICIAL);
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "COULD_NOT_CHECK", { timeout: 120_000 });
  await expect(page.getByTestId("checks").locator("li.skip")).toHaveCount(7);
});
