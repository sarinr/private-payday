// Fixed-layout tables every 20 px from 320 to 1400: no cell cuts its text ("Paym…") or adds "...",
// and the page never scrolls sideways. The official run's check is the public page with them.
import { readFileSync } from "node:fs";
import { expect, test } from "./fixtures.ts";

const run = (JSON.parse(readFileSync(new URL("../../../deployments/testnet-demo-v02.json", import.meta.url), "utf8")) as { official_run: { vault: string; period: number } }).official_run;
const widths = Array.from({ length: (1400 - 320) / 20 + 1 }, (_, i) => 320 + i * 20);

test("tables keep every cell whole, 320 to 1400 px", async ({ page, isMobile }) => {
  test.skip(isMobile, "desktop viewports");
  test.setTimeout(300_000);
  await page.goto(`/verify/${run.vault}/${run.period}`);
  await expect(page.getByTestId("result")).toHaveAttribute("data-result", "VERIFIED", { timeout: 180_000 });
  const problems: string[] = [];
  for (const w of widths) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(50);
    const found = await page.evaluate(() => {
      const out: string[] = [];
      for (const cell of document.querySelectorAll<HTMLElement>(".fixed-t th, .fixed-t td")) {
        const cs = getComputedStyle(cell);
        if (cs.textOverflow === "ellipsis") out.push(`"${cell.innerText}" ends in an ellipsis`);
        if (cell.scrollWidth > cell.clientWidth + 1) out.push(`"${cell.innerText}" is cut (${cell.scrollWidth} > ${cell.clientWidth})`);
      }
      const de = document.documentElement;
      if (de.scrollWidth > de.clientWidth + 0.5) out.push(`page scrolls sideways (${de.scrollWidth} > ${de.clientWidth})`);
      return out;
    });
    problems.push(...found.map((f) => `${w}px: ${f}`));
  }
  expect(problems).toEqual([]);
});
