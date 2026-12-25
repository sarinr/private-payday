#!/bin/sh
# Checks the committed wasm: each file matches SHA256SUMS, and the deployment
# file names the same hashes. With --rebuilt, also checks that the freshly
# built contracts in target/ are byte-identical to the committed files; that
# comparison runs first, so its result is printed even if the deployment
# check then fails.
set -eu
cd "$(dirname "$0")/.."
(cd deployments/wasm && sha256sum -c SHA256SUMS 2>/dev/null || shasum -a 256 -c SHA256SUMS)
# The v0.1.0 vault and factory, still running in the v0.1.0 deployments.
(cd deployments/wasm/v0.1 && sha256sum -c SHA256SUMS 2>/dev/null || shasum -a 256 -c SHA256SUMS)
if [ "${1:-}" = "--rebuilt" ]; then
  for c in payday_vault payday_factory confidential_usdc demo_faucet; do
    built=$( (sha256sum "target/wasm32v1-none/release/$c.wasm" 2>/dev/null || shasum -a 256 "target/wasm32v1-none/release/$c.wasm") | cut -c1-64)
    want=$(grep " $c.wasm" deployments/wasm/SHA256SUMS | cut -c1-64)
    if [ "$built" != "$want" ]; then echo "$c.wasm: rebuilt $built != committed $want" >&2; exit 1; fi
    echo "$c.wasm: rebuilt == committed ($want)"
  done
fi
# Each deployment file names the hashes that are on testnet. The test-dollar
# deployments also run demo_faucet; the Circle testnet USDC ones do not. The
# v0.1.0 deployments run the vault and factory kept in deployments/wasm/v0.1.
for f in deployments/testnet-demo.json deployments/testnet-circle.json deployments/testnet-demo-v02.json deployments/testnet-circle-v02.json; do
  [ -f "$f" ] || continue
  F="$f" node -e '
const fs = require("fs");
const read = (p) => Object.fromEntries(fs.readFileSync(p, "utf8").trim().split("\n").map(l => { const [h, f] = l.split(/\s+/); return [f.replace(/\.wasm$/, ""), h]; }));
const dep = JSON.parse(fs.readFileSync(process.env.F, "utf8"));
const v01 = /testnet-(demo|circle)\.json$/.test(process.env.F);
const sums = { ...read("deployments/wasm/SHA256SUMS"), ...(v01 ? read("deployments/wasm/v0.1/SHA256SUMS") : {}) };
let bad = 0;
for (const [n, h] of Object.entries(dep.wasm_hashes)) if (sums[n] !== h) { console.error(`${n}: deployment ${h} != committed ${sums[n]}`); bad++; }
if (bad) process.exit(1);
console.log(`${process.env.F}: deployment hashes match the committed wasm`);
'
done
