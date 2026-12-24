#!/bin/sh
# Fails if a tracked file is a scratch file (names starting with "_", or
# *.tmp, *.bak, *.orig) or contains a local path (/Users/, /private/tmp,
# /var/folders, /home/<user>/).
set -eu
cd "$(dirname "$0")/.."
status=0
scratch=$(git ls-files | grep -E '(^|/)_[^/]*\.(m?js|ts|tsx|py|sh)$|\.(tmp|bak|orig)$' || true)
if [ -n "$scratch" ]; then
  echo "scratch files are tracked:"; echo "$scratch" | sed 's/^/  /'; status=1
fi
paths=$(git ls-files -z | xargs -0 grep -IlE '/Users/|/private/tmp|/var/folders|/home/[a-z][a-z0-9_-]*/' -- 2>/dev/null | grep -v '^scripts/check-repo.sh$' || true)
if [ -n "$paths" ]; then
  echo "files contain a local path:"; echo "$paths" | sed 's/^/  /'; status=1
fi
[ $status -eq 0 ] && echo "repository check: no scratch files, no local paths"
exit $status
