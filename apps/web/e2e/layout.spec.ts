// Layout shift on every public page load and every main button press of the
// public pages, desktop and phone (Chromium measures it; the payroll flows
// measure theirs in payroll.spec.ts and wallet.spec.ts). Above 0.02 fails,
// counting the shifts right after a click too.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const VAULT = "CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS";
const loaded: [string, string, (p: Page) => Promise<void>][] = [
  ["home", "/", (p) => expect(p.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 })],
  ["check", "/check", (p) => expect(p.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 })],
  ["verify link", `/verify/${VAULT}/202612`, (p) => expect(p.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 })],
  ["no run", `/verify/${VAULT}/202601`, (p) => expect(p.getByTestId("result")).toHaveAttribute("data-result", "NO_RUN", { timeout: 120_000 })],
  ["salary proof", "/proof", (p) => expect(p.getByTestId("proof-file")).toBeAttached()],
  ["how it works", "/how", (p) => expect(p.getByRole("heading", { name: "How it works" })).toBeVisible()],
  ["payroll start", "/payroll", (p) => expect(p.getByTestId("start-go")).toBeVisible()],
  ["join, bad link", "/join", (p) => expect(p.getByRole("heading", { name: "This invite link is not complete" })).toBeVisible()],
  ["prover check", "/prover-check", (p) => expect(p.getByTestId("prover-run")).toBeVisible()],
];

test.describe("layout shift", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "the Layout Instability API is in Chromium");

  for (const [name, path, ready] of loaded) {
    test(`page load: ${name}`, async ({ page, layout }) => {
      await page.goto(path);
      await ready(page);
      await layout.check(`load ${name}`);
    });
  }

  test("main buttons on public pages: check, start choices, underpay, prover", async ({ page, layout }) => {
    test.setTimeout(400_000);
    await page.goto("/check");
    await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 });
    await layout.check("load check");
    await page.getByTestId("check-input").fill(`${VAULT}/202601`);
    await layout.mark();
    await page.getByTestId("check-go").click();
    await expect(page.getByTestId("result")).toHaveAttribute("data-result", "NO_RUN", { timeout: 120_000 });
    await layout.check("press Check");

    await page.goto("/payroll");
    await layout.mark();
    await page.getByTestId("task-paid").click();
    await page.getByTestId("acct-temp").click();
    await layout.check("press start choices");

    await page.goto("/");
    await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 });
    await layout.mark();
    await page.getByTestId("underpay-send").click();
    await expect(page.getByTestId("cheat-result")).toContainText("error 20", { timeout: 150_000 });
    await layout.check("press Send the short payment");

    await page.goto("/prover-check");
    await layout.mark();
    await page.getByTestId("prover-run").click();
    await expect(page.getByTestId("prover-done")).toBeVisible({ timeout: 240_000 });
    await layout.check("press Run the prover check");
  });
});
