// /.well-known/stellar.toml (SEP-1): lists the deployed test dollar, and is the only file served with CORS.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { t } from "./harness.ts";
import { NEW } from "../src/config.ts";

const at = (p: string) => new URL(p, import.meta.url);
/** The deployment the app creates payrolls in. */
const dep = NEW;
execFileSync(process.execPath, ["scripts/stellar-toml.mjs"], { cwd: at(".."), stdio: "ignore" });
const toml = readFileSync(at("../public/.well-known/stellar.toml"), "utf8");
const headers = readFileSync(at("../public/_headers"), "utf8");

await t("stellar.toml names the network, the site and the deployed test dollar", () => {
  assert.ok(toml.includes(`NETWORK_PASSPHRASE="${dep.network.passphrase}"`));
  assert.ok(toml.includes(`contract="${dep.contracts.underlying}"`));
  assert.equal(toml.match(/^contract=/gm)?.length, 1);
  assert.ok(toml.includes('ORG_URL="https://private-payday.pages.dev"'));
});
await t("only stellar.toml is served with CORS, as text", () => {
  const [site, file] = headers.split("/.well-known/stellar.toml");
  assert.match(site!, /! Access-Control-Allow-Origin/);
  assert.match(file!, /Access-Control-Allow-Origin: \*/);
  assert.match(file!, /Content-Type: text\/plain/);
});
