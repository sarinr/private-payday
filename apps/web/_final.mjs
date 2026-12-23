import { chromium } from "@playwright/test";
const U = "https://private-payday.pages.dev", O = "/private/tmp/claude-501/s/379248845110/scratchpad/final-shots/";
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const phone = await b.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2 });
const both = async (p, name, path, ready) => {
  for (const [c, tag] of [[ctx, "desktop"], [phone, "phone"]]) {
    const pg = await c.newPage(); await pg.goto(U + path); if (ready) await ready(pg); await pg.waitForTimeout(400);
    await pg.screenshot({ path: `${O}${name}-${tag}.png`, fullPage: true }); await pg.close();
  }
};
const OFF = "/verify/CDAR3XPM7XDU6GWQYZVGPN5MNYE2YNTKYVJZPFJ2UOVPQ472ODIH3MR3/202612";
await both(null, "01-check-verified", OFF, (p) => p.locator('[data-result="VERIFIED"]').waitFor({ timeout: 90000 }));
await both(null, "02-check-checking", OFF, (p) => p.locator('[data-testid="loading"]').waitFor());
await both(null, "03-check-incomplete", "/verify/CD36O2EBAFWGPWYLNS46YOT2HG7444FXJFTAPMQ3A272NP2P4IPDUSAB/202612", (p) => p.locator('[data-result="INCOMPLETE"]').waitFor({ timeout: 90000 }));
await both(null, "04-check-no-run", "/verify/CDAR3XPM7XDU6GWQYZVGPN5MNYE2YNTKYVJZPFJ2UOVPQ472ODIH3MR3/202601", (p) => p.locator('[data-result="NO_RUN"]').waitFor({ timeout: 90000 }));
await both(null, "05-check-failed-not-a-vault", "/verify/CA57AIGKOBMVHMZZRIA5OIQH5YQEY44IAYMNHHXTUYMXJZLQZVVYOMIO/202612", (p) => p.locator('[data-result]').waitFor({ timeout: 90000 }));
// Could not check: block Stellar RPC.
for (const [c, tag] of [[ctx, "desktop"], [phone, "phone"]]) {
  const pg = await c.newPage(); await pg.route("https://soroban-testnet.stellar.org/**", (r) => r.abort());
  await pg.goto(U + OFF); await pg.locator('[data-testid="result"]').waitFor({ timeout: 120000 }); await pg.locator('.verdict.unknown').waitFor({ timeout: 120000 });
  await pg.screenshot({ path: `${O}06-check-could-not-check-${tag}.png`, fullPage: true }); await pg.close();
}
// Cheat refused.
for (const [c, tag] of [[ctx, "desktop"], [phone, "phone"]]) {
  const pg = await c.newPage(); await pg.goto(U + OFF); await pg.getByRole("button", { name: "Send the short payment" }).click();
  await pg.locator('[data-testid="cheat-step"]').waitFor(); await pg.locator("#cheat").screenshot({ path: `${O}07-cheat-proof-running-${tag}.png` });
  await pg.locator('[data-testid="cheat-result"]').waitFor({ timeout: 150000 }); await pg.locator("#cheat").screenshot({ path: `${O}08-cheat-refused-${tag}.png` }); await pg.close();
}
await both(null, "09-how-it-works", "/how");
await both(null, "10-prover-check", "/prover-check");
for (const [c, tag] of [[ctx, "desktop"], [phone, "phone"]]) {
  const pg = await c.newPage(); await pg.goto(U + "/prover-check"); await pg.getByRole("button", { name: "Run the prover check" }).click();
  await pg.locator('[data-testid="prover-done"]').waitFor({ timeout: 170000 }); await pg.screenshot({ path: `${O}11-prover-done-${tag}.png`, fullPage: true }); await pg.close();
}
// Guest payroll, desktop, with phone captures of the same tab state.
const g = await ctx.newPage(); await g.goto(U + "/guest");
const shotBoth = async (name) => {
  await g.waitForTimeout(400); await g.screenshot({ path: `${O}${name}-desktop.png`, fullPage: true });
  await g.setViewportSize({ width: 360, height: 780 }); await g.waitForTimeout(400); await g.screenshot({ path: `${O}${name}-phone.png`, fullPage: true });
  await g.setViewportSize({ width: 1280, height: 900 });
};
await shotBoth("12-guest-setup");
await g.getByTestId("create-guests").click(); await g.getByTestId("roles").waitFor({ timeout: 300000 });
await g.waitForFunction(() => JSON.parse(sessionStorage.getItem("payday.guest.v1")).workers.every((x) => x.registered), null, { timeout: 300000 });
await g.locator('[data-testid="busy"]').waitFor({ state: "detached", timeout: 60000 }).catch(() => {});
await shotBoth("13-employer-create");
await g.getByTestId("create-company").click(); await g.getByTestId("download-backup").waitFor({ timeout: 180000 });
await shotBoth("14-employer-backup");
await g.getByTestId("skip-backup").click(); await shotBoth("15-employer-offer");
await g.getByTestId("offer-all").click(); await g.locator('[data-testid="busy"]').waitFor(); await shotBoth("16-employer-offer-running");
await g.getByTestId("offer-0").waitFor({ state: "detached", timeout: 300000 }); await g.locator('[data-testid="busy"]').waitFor({ state: "detached", timeout: 300000 });
for (let i = 0; i < 3; i++) {
  await g.getByTestId(`role-worker-${i}`).click(); const panel = g.getByTestId(`worker-${i}`); await panel.getByTestId("salary").waitFor({ timeout: 90000 });
  if (i === 0) await shotBoth("17-worker-offer");
  if (i < 2) { await panel.getByRole("button", { name: "Accept" }).click(); await panel.getByText("Status: accepted").waitFor({ timeout: 120000 }); }
}
await g.getByTestId("role-employer").click(); await g.getByTestId("refresh").click(); await g.waitForTimeout(3000);
await g.getByTestId("open-run").click(); await g.getByTestId("open-warning").waitFor(); await shotBoth("18-employer-open-warning");
await g.getByTestId("open-anyway").click(); await g.getByTestId("fund-run").waitFor({ timeout: 120000 }); await shotBoth("19-employer-lock");
await g.getByTestId("fund-run").click(); await g.getByTestId("pay-everyone").waitFor({ timeout: 180000 }); await g.waitForFunction(() => !document.querySelector('[data-testid="pay-everyone"]').disabled, null, { timeout: 60000 });
await g.getByTestId("pay-everyone").click(); await g.locator('[data-pay-status="paid"]').first().waitFor({ timeout: 180000 }); await shotBoth("20-employer-paying");
await g.getByTestId("role-auditor").click(); await g.waitForTimeout(300); await g.screenshot({ path: `${O}21-tab-shows-paying-desktop.png` });
await g.getByTestId("role-employer").click(); await g.getByTestId("verify-link").waitFor({ timeout: 300000 }); await shotBoth("22-employer-done");
await g.getByTestId("role-worker-0").click(); await g.getByTestId("balance").waitFor({ timeout: 120000 }); await shotBoth("23-worker-payslip");
await g.getByTestId("withdraw-open").click(); await g.getByTestId("withdraw-amount").fill("1000"); await shotBoth("24-worker-withdraw-warning");
await g.getByTestId("withdraw-confirm").click(); await g.getByTestId("withdraw-result").waitFor({ timeout: 180000 }); await shotBoth("25-worker-withdrawn");
await g.getByTestId("role-worker-2").click(); await g.getByTestId("worker-2").getByTestId("salary").waitFor({ timeout: 90000 }); await shotBoth("26-worker-not-on-run");
await g.getByTestId("role-auditor").click(); await shotBoth("27-auditor-empty");
await g.getByTestId("audit").click(); await g.getByTestId("audit-total").waitFor({ timeout: 120000 }); await shotBoth("28-auditor-copy");
console.log("withdraw link:", await g.getByTestId("withdraw-result").getByRole("link").getAttribute("href").catch(() => "n/a"));
await b.close();
