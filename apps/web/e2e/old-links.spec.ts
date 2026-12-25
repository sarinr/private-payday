// Old links keep working, and a payroll from an earlier deployment is explained.
import { expect, test } from "./fixtures.ts";

test("old links open the right place", async ({ page }) => {
  await page.goto("/guest");
  await expect(page.getByRole("heading", { name: "What do you want to do?" })).toBeVisible();
  await page.goto("/proof");
  await expect(page.getByRole("heading", { name: "Check a salary proof" })).toBeVisible();
  await page.goto("/how");
  await expect(page.locator("main h1")).toBeVisible();
  await page.goto("/verify/CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS/202612");
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 });
  await page.goto("/prover-check");
  await expect(page.locator("main h1")).toBeVisible();
});

test("a payroll from an earlier deployment is explained, with a fresh start", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => sessionStorage.setItem("payday.book.v2", JSON.stringify({ version: 2, mode: "temp", task: "pay", factory: "CAD5KLANZ33BRT3W4IE2RJ7YR7MRHCF4TMCUH3HCUMPQTM5JCKBJNBDQ", employer: { address: "G" }, workers: [], team: [], activity: [] })));
  await page.goto("/payroll");
  await expect(page.getByTestId("old-deployment")).toBeVisible();
  await page.getByTestId("fresh-start").click();
  await expect(page.getByRole("heading", { name: "What do you want to do?" })).toBeVisible();
});
