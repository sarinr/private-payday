// A short smoke test for Firefox, Safari (WebKit) and a phone: the live check, the refused underpayment
// and a proof made in the browser.
import { expect, test } from "../fixtures.ts";

test("the official run verifies, an underpayment is refused with error 20, and the prover works", async ({ page }) => {
  test.setTimeout(600_000);
  await page.goto("/");
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 });
  await page.getByTestId("underpay-send").click();
  const result = page.getByTestId("cheat-result");
  await expect(result).toContainText("error 20", { timeout: 150_000 });
  await expect(result.getByRole("link", { name: /See the transaction/ })).toHaveAttribute("href", /stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}/);
  await page.goto("/prover-check");
  await page.getByTestId("prover-run").click();
  const done = page.getByTestId("prover-done");
  await expect(done).toBeVisible({ timeout: 400_000 });
  expect(await done.getAttribute("data-isolated")).toBe("true");
});
