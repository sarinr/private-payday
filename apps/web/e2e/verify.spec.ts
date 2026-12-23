import { expect, test } from "./fixtures.ts";

test("home opens the official run and verifies it live", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/");
  await expect(page).toHaveURL(/\/verify\/C[A-Z0-9]{55}\/\d{6}$/);
  await expect(page.getByTestId("result")).toContainText("VERIFIED");
  await expect(page.locator(".checks li")).toHaveCount(7);
  await expect(page.locator(".checks li.ok")).toHaveCount(7);
  await expect(page.getByTestId("reclaim")).toContainText("300 s (demo setting");
  await expect(page.locator("table.workers tbody tr")).toHaveCount(5);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  expect(errors).toEqual([]);
});

test("the cheat run shows as not complete", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "see that run" }).click();
  await expect(page.getByTestId("result")).toContainText("INCOMPLETE");
  await expect(page.locator(".checks li.wait")).not.toHaveCount(0);
});

test("phone width has no horizontal scroll", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("result")).toContainText("VERIFIED");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a direct verify link works, and again after a reload", async ({ page }) => {
  await page.goto("/verify/CDAR3XPM7XDU6GWQYZVGPN5MNYE2YNTKYVJZPFJ2UOVPQ472ODIH3MR3/202612");
  await expect(page.getByTestId("result")).toContainText("VERIFIED");
  await page.reload();
  await expect(page.getByTestId("result")).toContainText("VERIFIED");
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
});
