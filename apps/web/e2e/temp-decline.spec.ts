// A temporary-account worker declines: their page says so, also after a reload.
import { expect, test } from "./fixtures.ts";

test("a temporary-account worker who declined sees that they declined", async ({ page }, info) => {
  test.skip(info.project.name !== "chrome", "Chrome desktop");
  test.setTimeout(900_000);
  await page.goto("/payroll");
  await page.getByTestId("acct-temp").click();
  await page.getByTestId("start-go").click();
  await expect(page.getByTestId("company-name")).toBeVisible({ timeout: 180_000 });
  await page.getByTestId("create-company").click();
  for (let i = 0; i < 3; i++) await expect(page.getByTestId(`salary-${i}`)).toBeVisible({ timeout: 600_000 });
  for (let i = 0; i < 3; i++) await page.getByTestId(`salary-${i}`).fill("1000");
  await page.getByTestId("send-offers").click();
  await expect(page.getByTestId("switch-hint")).toBeVisible({ timeout: 180_000 });
  await page.getByTestId("viewing-as").click();
  await page.getByTestId("viewing-as-worker1").click();
  await expect(page.getByTestId("offer")).toBeVisible({ timeout: 120_000 });
  await page.getByTestId("decline-offer").click();
  await expect(page.getByTestId("declined-offer")).toBeAttached({ timeout: 180_000 });
  await expect(page.getByText("No offer yet")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("declined-offer")).toBeAttached({ timeout: 120_000 });
});
