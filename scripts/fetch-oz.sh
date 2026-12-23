#!/bin/sh
# Fetches OpenZeppelin stellar-contracts v0.8.0 into vendor/oz (not committed),
# to rebuild the auditor and verifier wasm in contracts/testdata.
set -eu
cd "$(dirname "$0")/.."
TAG=v0.8.0
COMMIT=ddc327eb92d63709436da3a8455f641c2d5476c5
[ -d vendor/oz/.git ] || git clone --quiet --depth 1 -b "$TAG" https://github.com/OpenZeppelin/stellar-contracts vendor/oz
test "$(git -C vendor/oz rev-parse HEAD)" = "$COMMIT" || { echo "vendor/oz is not at $COMMIT" >&2; exit 1; }
echo "vendor/oz at $TAG ($COMMIT)"
