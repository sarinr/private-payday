// Guest wallets saved with an earlier deployment: the page says so, offers
// the old backup, and removes the wallets only after an explicit confirm.
import { expect, test } from "./fixtures.ts";

const OLD = {
  mode: "guest",
  createdAt: "2026-12-01T00:00:00.000Z",
  employer: { secret: "S-not-a-real-key", address: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF" },
  workers: [],
  company: { name: "Old Co", vault: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM", vaultRoot: "00", auditorSecret: "00", auditorId: 1, backupDownloaded: false, agreements: [] },
};

test("wallets from an earlier deployment get a clear message and a confirmed fresh start", async ({ page }) => {
  await page.goto("/guest");
  await page.evaluate((w) => sessionStorage.setItem("payday.guest.v1", JSON.stringify(w)), OLD);
  await page.reload();
  await expect(page.getByTestId("old-deployment")).toContainText("earlier contracts");
  await expect(page.getByTestId("roles")).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.getByTestId("old-download").click();
  expect((await download).suggestedFilename()).toBe("payday-guest-wallets-earlier.json");

  await page.getByTestId("fresh-start").click();
  await expect(page.getByTestId("fresh-confirm-box")).toContainText("including the vault key");
  // Nothing is removed until the guest confirms.
  expect(await page.evaluate(() => sessionStorage.getItem("payday.guest.v1"))).not.toBeNull();
  await page.getByTestId("fresh-confirm").click();
  await expect(page.getByTestId("create-guests")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("payday.guest.v1"))).toBeNull();
});
