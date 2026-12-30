// Old links keep working, and payrolls that were open in a tab before an update are not lost.
import { readFileSync } from "node:fs";
import { expect, test } from "../fixtures.ts";
import { WALLET, walletPage } from "../wallet.ts";

const START = "What do you want to try?";

test("old links: guests go to the demo, a wallet to its dashboard; the other pages stay", async ({ page, browser }) => {
  for (const path of ["/guest", "/payroll"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: START })).toBeVisible();
    await expect(page).toHaveURL(/\/demo$/);
  }
  await page.goto("/verify/CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS/202612");
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 });
  await page.goto("/join");
  await expect(page.getByRole("heading", { name: "This invite link is not complete" })).toBeVisible();
  await page.goto("/how#limits");
  await expect(page.getByRole("heading", { name: "How it works" })).toBeVisible();
  const w = await walletPage(browser);
  await w.page.goto(WALLET);
  await w.page.getByTestId("connect").click();
  await expect(w.page.getByTestId("choose-role")).toBeVisible();
  await w.page.goto(`${WALLET}/payroll`);
  await expect(w.page.getByTestId("choose-role")).toBeVisible();
  await w.page.getByTestId("choose-employee").click();
  await expect(w.page).toHaveURL(/\/employee$/);
  await w.ctx.close();
});

test("a payroll from an earlier deployment or version is explained, offered as a file and kept", async ({ page }) => {
  await page.goto("/how");
  await page.evaluate(() => sessionStorage.setItem("payday.book.v2", JSON.stringify({ version: 2, mode: "temp", task: "pay", factory: "CAD5KLANZ33BRT3W4IE2RJ7YR7MRHCF4TMCUH3HCUMPQTM5JCKBJNBDQ", employer: { address: "G" }, workers: [], team: [] })));
  await page.goto("/payroll");
  await expect(page.getByTestId("old-deployment")).toBeVisible();
  await page.getByTestId("fresh-start").click();
  await expect(page.getByRole("heading", { name: START })).toBeVisible();

  const earlier = { mode: "guest", createdAt: "2026-12-24T10:00:00.000Z", employer: { secret: "S-test", address: "G" }, workers: [], company: { name: "Guest Co", vault: "CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS", period: 202612, agreements: [] } };
  await page.evaluate((e) => sessionStorage.setItem("payday.guest.v1", JSON.stringify(e)), earlier);
  await page.goto("/payroll");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("earlier-download").click()]);
  expect(JSON.parse(readFileSync((await dl.path())!, "utf8"))).toEqual(earlier);
  await page.getByTestId("earlier-start").click();
  await expect(page.getByRole("heading", { name: START })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("payday.guest.v1"))).not.toBeNull();
});
