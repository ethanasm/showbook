#!/usr/bin/env bash
# List the files changed since <base> that end up inside the native binary, so
# an over-the-air update can't carry them. Prints nothing when there are none.
#
#   bash scripts/mobile-native-changes.sh <base-ref> [head-ref]
#
# Everything else under apps/mobile/ (app/, components/, lib/, tests) is
# JavaScript that `eas update` ships.
set -euo pipefail
git diff --name-only "$1" "${2:-HEAD}" -- \
  'apps/mobile/package.json' \
  'apps/mobile/app.config.ts' \
  'apps/mobile/eas.json' \
  'apps/mobile/modules/' \
  'apps/mobile/assets/'
