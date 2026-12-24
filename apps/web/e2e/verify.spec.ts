import { expect, test } from "./fixtures.ts";

test("home opens the official run and verifies it live", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/");
  await expect(page).toHaveURL(/\/verify\/C[A-Z0-9]{55}\/\d{6}$/);
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED");
  await expect(page.locator(".checks li")).toHaveCount(7);
  console.log(`official run verified in ${await page.getByTestId("result").getAttribute("data-ms")} ms`);
  await expect(page.locator(".checks li.ok")).toHaveCount(7);
  await expect(page.getByTestId("reclaim")).toContainText("300 s (demo setting");
  await expect(page.locator("table.workers tbody tr")).toHaveCount(5);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  expect(errors).toEqual([]);
});

test("the cheat run shows as not complete", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "see that run" }).click();
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "INCOMPLETE");
  await expect(page.locator(".checks li.wait")).not.toHaveCount(0);
});

test("phone width has no horizontal scroll", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a direct verify link works, and again after a reload", async ({ page }) => {
  await page.goto("/verify/CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS/202612");
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED");
  await page.reload();
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED");
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
});

test("all seven checks show at once and the verdict waits for them", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".checks li")).toHaveCount(7);
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED");
  await expect(page.locator(".checks li.checking")).toHaveCount(0);
});

test("a period with no run says so, without failed checks", async ({ page }) => {
  await page.goto("/verify/CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS/202601");
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "NO_RUN");
  await expect(page.getByTestId("result")).toContainText("no payroll run for January 2026");
  await expect(page.locator(".checks li.bad")).toHaveCount(0);
});

test("the proof limits link goes to OpenZeppelin's section, in a new tab", async ({ page }) => {
  const href = "https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/confidential/README.md#zero-knowledge-setting";
  for (const [path, id] of [["/", "zk-link"], ["/how", "zk-link-how"]] as const) {
    await page.goto(path);
    const a = page.getByTestId(id);
    await expect(a).toHaveAttribute("href", href);
    await expect(a).toHaveAttribute("target", "_blank");
    await expect(a).toHaveAttribute("rel", "noreferrer");
  }
});

test("when Stellar RPC cannot be reached: could not check, and all seven checks still listed", async ({ page }, info) => {
  test.skip(info.project.name !== "chrome", "checked once, in Chromium");
  await page.route("https://soroban-testnet.stellar.org/**", (r) => r.abort());
  await page.goto("/");
  await expect(page.locator(".verdict.unknown")).toBeVisible({ timeout: 120_000 });
  await expect(page.locator(".checks li.skip")).toHaveCount(7);
  expect((await page.locator(".checks li").first().boundingBox())!.x).toBeGreaterThan(0);
});
