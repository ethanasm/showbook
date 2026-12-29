#!/usr/bin/env bash
# Refuse a production release whose native code differs from the build testers
# got. The tag is pushed when a preview release starts, so it doesn't prove that
# build finished: look in TestFlight and Play before approving.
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
if ! git merge-base --is-ancestor HEAD origin/main; then
  echo "::error::This commit is not on main."
  exit 1
fi
# Separate assignments: `set -e` misses a failure inside a list or a test.
CHANGED="$(bash "$(dirname "$0")/mobile-native-changes.sh" "$TAG")"
PATCHES="$(git diff --name-only "$TAG" HEAD -- patches/)"
CHANGED="$CHANGED$PATCHES"
# The resolved versions of the app's own packages. The whole lockfile would
# refuse a release after every web-only update.
mobile_packages() { git show "$1:pnpm-lock.yaml" | awk '/^  apps\/mobile:$/ {on=1; next} /^  [^ ]/ {on=0} on'; }
THEN="$(mobile_packages "$TAG")"
NOW="$(mobile_packages HEAD)"
if [ "$THEN" != "$NOW" ]; then
  CHANGED="$CHANGED
pnpm-lock.yaml (apps/mobile)"
fi
if [ -n "$CHANGED" ]; then
  echo "::error::Native files changed since $TAG. Run this from the $TAG tag, or ship a new preview release first."
  echo "$CHANGED"
  exit 1
fi
echo "Version $VERSION has the native code of $TAG."
