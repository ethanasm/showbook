#!/usr/bin/env bash
# List the files changed since <base> that end up inside the native binary, so
# an over-the-air update can't carry them. Prints nothing when there are none.
#
#   bash scripts/mobile-native-changes.sh <base-ref> [head-ref]
#
# Everything else under apps/mobile/ (app/, components/, lib/, tests) is
# JavaScript that `eas update` ships.
# The paths are in mobile-native-paths.txt, which mobile-deploy.yml also reads.
set -euo pipefail
xargs git diff --name-only "$1" "${2:-HEAD}" -- < "$(dirname "$0")/mobile-native-paths.txt"
