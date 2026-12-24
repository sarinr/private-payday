#!/bin/sh
# Builds the contracts and copies the wasm the deploy script uses into
# deployments/wasm, with their sha256. Needs Rust and Stellar CLI 30.0.1.
# Not needed to run the demo or to redeploy: the built files are committed.
set -eu
cd "$(dirname "$0")/.."
sh scripts/build-contracts.sh
for c in payday_vault payday_factory confidential_usdc demo_faucet; do
  cp "target/wasm32v1-none/release/$c.wasm" deployments/wasm/
done
cp contracts/testdata/confidential_verifier_example.wasm contracts/testdata/confidential_auditor_example.wasm deployments/wasm/
(cd deployments/wasm && shasum -a 256 *.wasm > SHA256SUMS && cat SHA256SUMS)
