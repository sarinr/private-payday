// Writes public/.well-known/stellar.toml (SEP-1) from the deployment file, so
// the addresses it lists are always the deployed ones. Only fields SEP-1
// defines: the network passphrase, the project's name, site, description and
// GitHub account, and the test dollar as a currency (SEP-1 has a contract
// field only for SEP-41 tokens; the factory, vault and confidential token
// have no field). The contracts' home_domain metadata points here.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(process.cwd(), "../..");
const dep = JSON.parse(readFileSync(join(root, "deployments/testnet-demo-v02.json"), "utf8"));
const q = (s) => JSON.stringify(String(s));
const toml = `# SEP-1 file for Private Payday, a testnet demo. Generated from
# deployments/testnet-demo-v02.json by apps/web/scripts/stellar-toml.mjs.
VERSION="2.7.0"
NETWORK_PASSPHRASE=${q(dep.network.passphrase)}

[DOCUMENTATION]
ORG_NAME="Private Payday"
ORG_URL="https://private-payday.pages.dev"
ORG_DESCRIPTION="Confidential payroll on Stellar testnet. Open source, unaudited, testnet only."
ORG_GITHUB="sarinr"

[[CURRENCIES]]
code="PTD"
contract=${q(dep.contracts.underlying)}
name="Payday Test Dollar"
desc="A test dollar for the Private Payday demo on testnet. Not USDC and worth nothing."
status="test"
is_asset_anchored=false
display_decimals=2
`;
const dir = join(process.cwd(), "public/.well-known");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "stellar.toml"), toml);
console.log(`wrote public/.well-known/stellar.toml (PTD ${dep.contracts.underlying})`);
