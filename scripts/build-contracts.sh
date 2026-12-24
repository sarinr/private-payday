#!/bin/sh
# Builds the four contracts with the metadata flags. The only build command:
# local builds, CI and the docs all use it, so the wasm hashes cannot differ.
# Needs the Rust version in rust-toolchain.toml and Stellar CLI 30.0.1.
set -eu
cd "$(dirname "$0")/.."
stellar contract build \
  --meta source_repo=github:sarinr/private-payday \
  --meta home_domain=private-payday.pages.dev
