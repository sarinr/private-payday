// /.well-known/stellar.toml (SEP-1): served as text with CORS for that file
// only, listing the deployed test dollar. Requests only, so one project runs it.
import { readFileSync } from "node:fs";
import { expect, test } from "./fixtures.ts";

const dep = JSON.parse(readFileSync(new URL("../../../deployments/testnet-demo.json", import.meta.url), "utf8"));

test("stellar.toml is served with CORS and the deployed addresses", async ({ request }, info) => {
  test.skip(info.project.name !== "chrome", "requests only: one project is enough");
  const res = await request.get("/.well-known/stellar.toml");
  expect(res.status()).toBe(200);
  expect(res.headers()["access-control-allow-origin"]).toBe("*");
  expect(res.headers()["content-type"]).toMatch(/^text\/plain/);
  const body = await res.text();
  expect(body).toContain(`NETWORK_PASSPHRASE="${dep.network.passphrase}"`);
  expect(body).toContain(`contract="${dep.contracts.underlying}"`);
  expect(body).toContain('ORG_URL="https://private-payday.pages.dev"');
  const home = await request.get("/");
  expect(home.headers()["access-control-allow-origin"]).toBeUndefined();
});
