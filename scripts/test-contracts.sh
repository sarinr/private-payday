#!/bin/sh
# Build the contract wasm (the factory tests deploy the compiled vault), then
# run every contract test and clippy.
set -eu
sh scripts/build-contracts.sh
cargo test
cargo clippy --all-targets -- -D warnings
