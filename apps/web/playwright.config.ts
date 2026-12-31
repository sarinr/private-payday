import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// BASE_URL points at a deployment; without it, the production build is served locally on 4173 and the
// wallet-test build, when there is one, on 4174.
const base = process.env.BASE_URL ?? "http://localhost:4173";
const serve = (dist: string, port: number) => ({ command: "node scripts/serve-dist.mjs", env: { DIST: dist, PORT: String(port) }, url: `http://localhost:${port}`, reuseExistingServer: false, timeout: 60_000 });

export default defineConfig({
  testDir: "e2e",
  timeout: 180_000,
  expect: { timeout: 90_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"]],
  // No action waits for the whole test: a missing element fails within a minute, with the page text.
  use: { baseURL: base, trace: "retain-on-failure", actionTimeout: 60_000, video: process.env.VIDEO ? { mode: "on", size: { width: 1280, height: 800 } } : "off" },
  webServer: [
    ...(process.env.BASE_URL ? [] : [serve("dist", 4173)]),
    ...(process.env.WALLET_BASE_URL || !existsSync("dist-wallet-test") ? [] : [serve("dist-wallet-test", 4174)]),
  ],
  projects: [
    // On every push.
    { name: "quick", testDir: "e2e/quick", use: { ...devices["Desktop Chrome"] } },
    // By hand before a merge: .github/workflows/full.yml.
    { name: "full", testDir: "e2e/full", testIgnore: "smoke.spec.ts", use: { ...devices["Desktop Chrome"] } },
    { name: "smoke-firefox", testDir: "e2e/full", testMatch: "smoke.spec.ts", use: { ...devices["Desktop Firefox"] } },
    { name: "smoke-safari", testDir: "e2e/full", testMatch: "smoke.spec.ts", use: { ...devices["Desktop Safari"] } },
    { name: "smoke-phone", testDir: "e2e/full", testMatch: "smoke.spec.ts", use: { ...devices["Pixel 7"] } },
    // Needs a funded EVM key.
    { name: "manual", testDir: "e2e/manual", use: { ...devices["Desktop Chrome"] } },
  ],
});
