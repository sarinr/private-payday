import { defineConfig, devices } from "@playwright/test";

// BASE_URL points at a deployment; without it, the production build is served locally.
const base = process.env.BASE_URL ?? "http://localhost:4173";

export default defineConfig({
  testDir: "e2e",
  timeout: 180_000,
  expect: { timeout: 90_000 },
  fullyParallel: true,
  retries: 0,
  reporter: [["list"]],
  // No action waits for the whole test: a missing element fails within a minute, with the page text.
  use: { baseURL: base, trace: "retain-on-failure", actionTimeout: 60_000 },
  webServer: process.env.BASE_URL
    ? undefined
    : { command: "node scripts/serve-dist.mjs", url: base, reuseExistingServer: false, timeout: 60_000 },
  projects: [
    { name: "chrome", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "safari", use: { ...devices["Desktop Safari"] } },
    { name: "phone-chrome", use: { ...devices["Pixel 7"] } },
    { name: "phone-safari", use: { ...devices["iPhone 15"] } },
    // Firefox has no mobile emulation: a phone-sized window.
    { name: "phone-firefox", use: { browserName: "firefox", viewport: { width: 412, height: 915 } } },
  ],
});
