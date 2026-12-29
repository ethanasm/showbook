#!/usr/bin/env bash
# Refuse a production release whose native code testers never had.
#
# Preview and production builds of one version share an update runtime
# (`runtimeVersion: appVersion`), so the public build has to match the
# `mobile-v<version>` build that went to TestFlight and Play internal testing.
# The same check keeps a production over-the-air update from sending
# JavaScript that needs native code the installed app doesn't have.
set -euo pipefail
VERSION="$(node scripts/bump-mobile-version.mjs --print)"
TAG="mobile-v$VERSION"
if ! git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  echo "::error::No $TAG tag: version $VERSION has not been through TestFlight and Play internal testing. Run the preview release first."
  exit 1
fi
CHANGED="$(bash "$(dirname "$0")/mobile-native-changes.sh" "$TAG")"
if [ -n "$CHANGED" ]; then
  echo "::error::Native files changed since $TAG. Run this from the $TAG tag, or ship a new preview release first."
  echo "$CHANGED"
  exit 1
fi
echo "Version $VERSION matches $TAG."
