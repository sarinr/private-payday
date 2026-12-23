// Tiny test harness: plain functions, counted, process exits non-zero on failure.
export const results = { pass: 0, fail: 0 };
export function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    results.pass++;
    console.log(`  ✓ ${name}`);
  } else {
    results.fail++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
export function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}
