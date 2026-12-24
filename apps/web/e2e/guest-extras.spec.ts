// The guest-mode buttons the full payroll test does not press: skipping the
// vault key backup, Decline, and downloading, forgetting and loading a wallet backup.
import { expect, test } from "./fixtures.ts";
import { readFileSync } from "node:fs";

test("skip the vault key backup; a worker declines an offer; a wallet backup can be downloaded, forgotten and loaded", async ({ page }, info) => {
  test.skip(info.project.name !== "chrome", "runs once, in Chrome");
  test.setTimeout(600_000);
  await page.goto("/guest");
  await page.getByTestId("create-guests").click();
  await expect(page.getByTestId("roles")).toBeVisible({ timeout: 300_000 });
  await expect(page.getByTestId("busy")).toHaveCount(0, { timeout: 300_000 });

  // A worker whose registration did not finish: the page says so and finishes it.
  const allRegistered = () => page.evaluate(() => JSON.parse(sessionStorage.getItem("payday.guest.v1")!).workers.every((x: { registered: boolean }) => x.registered));
  await expect.poll(allRegistered, { timeout: 300_000 }).toBe(true);
  await page.evaluate(() => {
    const w = JSON.parse(sessionStorage.getItem("payday.guest.v1")!);
    w.workers[2].registered = false;
    sessionStorage.setItem("payday.guest.v1", JSON.stringify(w));
  });
  await page.reload();
  await expect(page.getByText("Setup is not finished: worker 3 is not registered")).toBeVisible();
  await page.getByTestId("finish-setup").click();
  await expect(page.getByTestId("finish-setup")).toHaveCount(0, { timeout: 120_000 });

  await page.getByTestId("create-company").click();
  await expect(page.getByTestId("download-backup")).toBeVisible({ timeout: 180_000 });
  // Guests may skip the vault key backup: this is test money.
  await page.getByTestId("skip-backup").click();
  await expect(page.getByTestId("employer").locator(".steps")).toHaveCount(0);
  await expect(page.locator(".steps li").first()).toContainText("Backup skipped");
  await expect(page.getByTestId("next-step")).toHaveText("Next: offer the salaries.");
  await page.getByTestId("salary-0").fill("2000");
  await page.getByTestId("offer-0").click();
  await expect(page.getByTestId("offer-0")).toHaveCount(0, { timeout: 120_000 });

  await page.getByTestId("role-worker-0").click();
  const panel = page.getByTestId("worker-0");
  await expect(panel.getByTestId("salary")).toHaveText("2,000 PTD", { timeout: 60_000 });
  await panel.getByRole("button", { name: "Decline" }).click();
  await expect(panel.getByText("Status: declined")).toBeVisible({ timeout: 120_000 });

  // Download the wallet backup, forget the wallets, load the backup.
  const dl = page.waitForEvent("download");
  await page.getByTestId("download-wallets").click();
  const file = await (await dl).path();
  const backup = JSON.parse(readFileSync(file, "utf8"));
  expect(backup.kind).toBe("payday-wallet-backup");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Forget guest wallets" }).click();
  await expect(page.getByTestId("create-guests")).toBeVisible();
  await page.getByTestId("load-backup").setInputFiles(file);
  await expect(page.getByTestId("roles")).toBeVisible();
  await page.getByTestId("role-worker-0").click();
  await expect(page.getByTestId("worker-0").getByText("Status: declined")).toBeVisible({ timeout: 60_000 });
});
