// A short accessibility check: axe (WCAG 2 A and AA, contrast included) and no sideways scroll on the
// main screens at desktop and 360 px, and the keyboard path to the main button.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures.ts";

const SCREENS: [string, (p: Page) => Promise<void>][] = [
  ["/", (p) => expect(p.getByTestId("start")).toBeVisible()],
  ["/check", (p) => expect(p.getByTestId("check-go")).toBeVisible()],
  ["/demo", (p) => expect(p.getByTestId("start-go")).toBeVisible()],
  ["/employer", (p) => expect(p.getByTestId("guest-panel")).toBeVisible()],
  ["/auditor", (p) => expect(p.getByTestId("open-access")).toBeVisible()],
  ["/proof", (p) => expect(p.getByRole("heading", { name: "Check a salary proof" })).toBeVisible()],
  ["/how", (p) => expect(p.getByRole("heading", { name: "How it works" })).toBeVisible()],
];

test("main screens: no axe violations and no sideways scroll, at 1280 and 360 px", async ({ page }) => {
  const problems: string[] = [];
  for (const [path, ready] of SCREENS) {
    await page.goto(path);
    await ready(page);
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 800 });
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      problems.push(...r.violations.map((v) => `${path} at ${width}: ${v.id} ${v.nodes[0]?.target.join(" ")}`));
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 0) problems.push(`${path} at ${width}: scrolls sideways by ${over} px`);
    }
  }
  expect(problems).toEqual([]);
});

test("keyboard: the skip link comes first, and the main button is reachable", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  const reached: string[] = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    reached.push(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.textContent?.trim() ?? ""));
  }
  expect(reached).toContain("Check");
  expect(reached).toContain("Start a payroll");
});
