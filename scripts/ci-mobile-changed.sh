#!/usr/bin/env bash
# Prints `true` if anything that can change the Expo web bundle or its tests
# differs between $1 and HEAD, else `false`. An empty or undiffable base
# prints `true`, so the tests run when in doubt.
#
# packages/shared is the only workspace package the bundle contains
# (@showbook/api is imported for types only, which `tsc` covers). .npmrc
# holds the hoisting Metro's resolution depends on.
set -uo pipefail

base="${1:-}"
if [ -n "$base" ] && git diff --quiet "$base" HEAD -- \
  apps/mobile packages/shared pnpm-lock.yaml .npmrc \
  .github/workflows/ci.yml scripts/ci-mobile-changed.sh; then
  echo false
else
  echo true
fi
