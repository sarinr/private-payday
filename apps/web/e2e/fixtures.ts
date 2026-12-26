// The Playwright `test` used by every spec: it fails a test whose page reports
// a Content-Security-Policy violation, in any engine, and gives `layout` to
// measure layout shift (Chromium has the Layout Instability API).
import { appendFileSync } from "node:fs";
import { expect, test as base, type Page } from "@playwright/test";

/** Most layout shift allowed for one page load or one main button press. */
export const MAX_SHIFT = 0.02;

export interface Layout {
  /** Starts a new measured step (a page load or a button press). */
  mark(): Promise<void>;
  /** Fails if the shift since the last mark is above MAX_SHIFT; counts shifts after input too. */
  check(label: string): Promise<number>;
}

async function readShifts(page: Page): Promise<{ v: number; input: boolean; src: string }[]> {
  return page.evaluate(() => (window as unknown as { __shifts?: { v: number; input: boolean; src: string }[] }).__shifts ?? []).catch(() => []);
}

export const test = base.extend<{ cspViolations: string[]; layout: Layout }>({
  cspViolations: [
    async ({ page }, use) => {
      const violations: string[] = [];
      await page.exposeBinding("__reportCsp", (_source, v: string) => void violations.push(v));
      await page.addInitScript(() => {
        document.addEventListener("securitypolicyviolation", (e) => {
          (window as unknown as { __reportCsp(v: string): void }).__reportCsp(`${e.violatedDirective} blocked ${e.blockedURI || "inline"}`);
        });
      });
      await use(violations);
      expect(violations, "Content-Security-Policy violations").toEqual([]);
    },
    { auto: true },
  ],
  layout: [
    async ({ page, browserName }, use, info) => {
      // Every layout-shift entry, including the ones right after a click or a key
      // (browsers leave those out of the usual score; we count them).
      await page.addInitScript(() => {
        const w = window as unknown as { __shifts: { v: number; input: boolean; src: string }[] };
        w.__shifts = [];
        try {
          new PerformanceObserver((list) => {
            for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean; sources?: { node?: Element | null }[] }[]) {
              const src = (e.sources ?? []).map((s) => (s.node ? `${s.node.nodeName.toLowerCase()}${s.node.getAttribute?.("data-testid") ? `[${s.node.getAttribute("data-testid")}]` : s.node.className && typeof s.node.className === "string" ? `.${s.node.className.split(" ")[0]}` : ""}` : "?")).join(" ");
              w.__shifts.push({ v: e.value, input: e.hadRecentInput, src });
            }
          }).observe({ type: "layout-shift", buffered: true });
        } catch {
          /* not Chromium */
        }
      });
      let from = 0;
      const supported = browserName === "chromium";
      await use({
        async mark() {
          from = (await readShifts(page)).length;
        },
        async check(label) {
          if (!supported) return 0;
          // Let the step settle: a frame, then a short idle.
          await page.waitForTimeout(600);
          const all = await readShifts(page);
          const step = all.slice(from);
          from = all.length;
          const sum = step.reduce((a, s) => a + s.v, 0);
          if (process.env.SHIFT_REPORT) appendFileSync(process.env.SHIFT_REPORT, `${info.project.name}\t${label}\t${sum.toFixed(4)}\t${step.map((s) => `${s.v.toFixed(4)}${s.input ? "*" : ""} ${s.src}`).join(" | ")}\n`);
          expect(sum, `layout shift at "${label}": ${step.map((s) => `${s.v.toFixed(4)} ${s.src}`).join(", ")}`).toBeLessThanOrEqual(MAX_SHIFT);
          return sum;
        },
      });
    },
    { auto: false },
  ],
});

export { expect };
