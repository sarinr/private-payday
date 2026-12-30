// Old links, and the line between the demo and the wallet area.
import assert from "node:assert/strict";
import { t } from "./harness.ts";
import { areaOf, oldPath } from "../src/lib/area.ts";

await t("old links: /guest to the demo; /payroll to the dashboard or the demo", () => {
  const guest = { connected: false, demoOpen: false };
  const wallet = { connected: true, demoOpen: false };
  assert.equal(oldPath("/guest", wallet), "/demo");
  assert.equal(oldPath("/payroll", guest), "/demo");
  assert.equal(oldPath("/payroll", wallet), "dashboard");
  assert.equal(oldPath("/payroll/x", wallet), "dashboard");
});
await t("a demo payroll open in the tab continues, also with a wallet connected", () => assert.equal(oldPath("/payroll", { connected: true, demoOpen: true }), "/demo"));
await t("current pages are not redirected", () => {
  for (const p of ["/", "/join", "/verify/C/1", "/check", "/proof", "/how", "/employer", "/employee", "/auditor", "/demo", "/payrolls"]) assert.equal(oldPath(p, { connected: true, demoOpen: false }), null);
});
await t("the demo and the wallet pages are separate areas; public pages belong to neither", () => {
  assert.equal(areaOf("/demo"), "demo");
  for (const p of ["/employer", "/employer/payroll", "/employee", "/auditor", "/join"]) assert.equal(areaOf(p), "wallet");
  for (const p of ["/", "/check", "/verify/C/1", "/demonstration"]) assert.equal(areaOf(p), null);
});
