// Accessibility: axe (WCAG 2 A and AA, contrast included) on every screen, at
// desktop and 360 px wide; no horizontal scroll; keyboard reach; reduced motion.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures.ts";

const SCREENS = [
  ["home", "/", async (p: import("@playwright/test").Page) => expect(p.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 })],
  ["check", "/verify/CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS/202612", async (p: import("@playwright/test").Page) => expect(p.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 120_000 })],
  ["no run", "/verify/CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS/202601", async (p: import("@playwright/test").Page) => expect(p.getByTestId("result")).toHaveAttribute("data-result", "NO_RUN", { timeout: 90_000 })],
  ["payroll start", "/payroll", async (p: import("@playwright/test").Page) => expect(p.getByTestId("start-go")).toBeVisible()],
  ["join with a bad link", "/join", async (p: import("@playwright/test").Page) => expect(p.getByRole("heading", { name: "This invite link is not complete" })).toBeVisible()],
  ["how it works", "/how", async (p: import("@playwright/test").Page) => expect(p.getByRole("heading", { name: "How it works" })).toBeVisible()],
  ["salary proof check", "/proof", async (p: import("@playwright/test").Page) => expect(p.getByRole("heading", { name: "Check a salary proof" })).toBeVisible()],
  ["prover check", "/prover-check", async (p: import("@playwright/test").Page) => expect(p.getByRole("button", { name: "Run the prover check" })).toBeVisible()],
] as const;

for (const width of [1280, 360]) {
  for (const [name, path, ready] of SCREENS) {
    test(`${name} at ${width} px: no axe violations, no horizontal scroll`, async ({ page }, info) => {
      test.skip(info.project.name !== "chrome", "checked once, in Chromium");
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await ready(page);
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(" ")}`)).toEqual([]);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
}

test("keyboard: skip link, main navigation and the main button are reachable", async ({ page }, info) => {
  test.skip(info.project.name !== "chrome", "checked once, in Chromium");
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  const reached: string[] = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    reached.push(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.textContent?.trim() ?? ""));
  }
  expect(reached).toContain("Payroll");
  expect(reached).toContain("Check");
  expect(reached).toContain("Start a payroll");
});

test("reduced motion: nothing animates", async ({ page }, info) => {
  test.skip(info.project.name !== "chrome", "checked once, in Chromium");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const animated = await page.evaluate(() => [...document.querySelectorAll("*")].filter((e) => getComputedStyle(e).animationName !== "none").length);
  expect(animated).toBe(0);
});
