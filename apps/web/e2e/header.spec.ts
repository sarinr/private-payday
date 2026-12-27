// The header at every width from 320 to 1100 px, in steps of 20, in its three
// states: no items overlap, none leave the window, and the page never scrolls
// sideways, and the right side stays beside the brand. Chromium runs it again
// with a classic, space-taking scrollbar.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const ADDRESS = "GDMCWGVKITOZMILNRUL6UXQQK3H2ITCLXIG2GFLOUZPZTTQZ3U75Q77V";
const VAULT = "CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS";
const widths = Array.from({ length: (1100 - 320) / 20 + 1 }, (_, i) => 320 + i * 20);

const states: [string, string, (p: Page) => Promise<void>][] = [
  ["Connect wallet", "/", async () => undefined],
  [
    "connected address",
    "/check",
    (p) =>
      p.addInitScript((a) => {
        localStorage.setItem("@StellarWalletsKit/selectedModuleId", "varial");
        localStorage.setItem("@StellarWalletsKit/activeAddress", a);
      }, ADDRESS),
  ],
  [
    "Viewing as Employer",
    "/payroll",
    (p) =>
      p.addInitScript(
        ([a, v]) => {
          const worker = (i: number) => ({ address: a, root: "00", auditor: "00", joined: true, name: `w${i}` });
          sessionStorage.setItem(
            "payday.book.v2",
            JSON.stringify({ version: 2, mode: "temp", task: "pay", factory: "C", employer: { address: a }, workers: [1, 2, 3, 4, 5].map(worker), company: { name: "Layout Co", vault: v, auditorId: 0 }, team: [] }),
          );
          sessionStorage.setItem("payday.view.v1", "employer");
        },
        [ADDRESS, VAULT],
      ),
  ],
];

const scrollbar = "html { overflow-y: scroll; } ::-webkit-scrollbar { width: 17px; height: 17px; } ::-webkit-scrollbar-thumb { background: #888; }";

async function measure(page: Page) {
  return page.evaluate(() => {
    const header = document.querySelector("header")!;
    const items = [
      header.querySelector(".brand"),
      ...header.querySelectorAll("nav a"),
      header.querySelector(".net"),
      header.querySelector(".hslot > *"),
    ].filter((e): e is Element => !!e && (e as HTMLElement).offsetParent !== null);
    const boxes = items.map((e) => ({ name: (e.textContent ?? "").trim() || e.className, r: e.getBoundingClientRect() }));
    const width = document.documentElement.clientWidth;
    const overlaps: string[] = [];
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i];
      if (a.r.left < 0 || a.r.right > width + 0.5) overlaps.push(`${a.name} outside the window (${Math.round(a.r.left)}–${Math.round(a.r.right)} of ${width})`);
      for (let j = i + 1; j < boxes.length; j++) {
        const b = boxes[j];
        const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (x > 0.5 && y > 0.5) overlaps.push(`${a.name} overlaps ${b.name}`);
      }
    }
    const brand = header.querySelector(".brand")!.getBoundingClientRect();
    const slot = header.querySelector(".hslot > *")!.getBoundingClientRect();
    if (Math.abs(brand.top + brand.height / 2 - (slot.top + slot.height / 2)) > 4) overlaps.push("the right side dropped below the brand");
    const sideways = document.documentElement.scrollWidth > width + 0.5 ? [`page scrolls sideways (${document.documentElement.scrollWidth} > ${width})`] : [];
    return [...overlaps, ...sideways];
  });
}

for (const withScrollbar of [false, true]) {
  test.describe(`header${withScrollbar ? ", visible scrollbar" : ""}`, () => {
    test.skip(({ browserName, isMobile }) => isMobile || (withScrollbar && browserName !== "chromium"), "desktop engines; the forced scrollbar is Chromium's");
    // The scrollbar style is added inline, which the site's CSP refuses.
    if (withScrollbar) test.use({ bypassCSP: true });

    for (const [state, path, setup] of states) {
      test(`${state}: 320 to 1100 px`, async ({ page }) => {
        await setup(page);
        await page.setViewportSize({ width: 1100, height: 800 });
        await page.goto(path);
        if (withScrollbar) await page.addStyleTag({ content: scrollbar });
        const slot = page.locator("header .hslot > *");
        await expect(slot).toBeVisible();
        if (state === "Viewing as Employer") await expect(slot).toContainText("Employer");
        if (state === "connected address") await expect(slot).toContainText(`${ADDRESS.slice(0, 4)}`);
        const problems: string[] = [];
        for (const w of widths) {
          await page.setViewportSize({ width: w, height: 800 });
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          for (const p of await measure(page)) problems.push(`${w} px: ${p}`);
        }
        expect(problems).toEqual([]);
      });
    }
  });
}
