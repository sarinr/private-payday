import { expect, test } from "./fixtures.ts";

test("try to cheat: the underpayment is refused with error 20", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Send the short payment" }).click();
  const result = page.getByTestId("cheat-result");
  await expect(result).toContainText("error 20", { timeout: 120_000 });
  await expect(result.getByRole("link", { name: "See the failed transaction" })).toHaveAttribute("href", /stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}/);
});

test("two visitors can try to cheat at the same time", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "concurrency is checked once");
  const pages = await Promise.all([browser.newPage(), browser.newPage()]);
  await Promise.all(pages.map((p) => p.goto("/")));
  await Promise.all(pages.map((p) => p.getByRole("button", { name: "Send the short payment" }).click()));
  for (const p of pages) await expect(p.getByTestId("cheat-result")).toContainText("error 20", { timeout: 150_000 });
  const links = await Promise.all(pages.map((p) => p.getByTestId("cheat-result").getByRole("link").getAttribute("href")));
  expect(links[0]).not.toEqual(links[1]);
});
