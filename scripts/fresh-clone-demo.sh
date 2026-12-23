#!/bin/sh
# Checks that a fresh clone runs `pnpm install && pnpm demo` with only Node and
# pnpm. Clones the committed HEAD into a temporary directory and runs there
# with a PATH that holds only node, pnpm and the basic system tools, so no Rust,
# no Stellar CLI and no Homebrew paths can be picked up.
set -eu
src="$(cd "$(dirname "$0")/.." && pwd)"
dir="${1:-$(mktemp -d)}/private-payday"
git clone --quiet "$src" "$dir"
bindir="$(mktemp -d)"
ln -s "$(command -v node)" "$bindir/node"
# pnpm's launcher finds its files relative to itself: put its own directory on
# PATH (it holds only pnpm), not a symlink.
pnpmdir="$(dirname "$(command -v pnpm)")"
cd "$dir"
echo "fresh clone at $dir ($(git rev-parse --short HEAD))"
start=$(date +%s)
env -i HOME="$HOME" PATH="$bindir:$pnpmdir:/usr/bin:/bin" sh -c 'pnpm install --frozen-lockfile && pnpm demo'
echo "install + demo: $(( $(date +%s) - start )) s"
