#!/usr/bin/env bash
# Prints `true` if the iPhone app's native code, or the launch check itself,
# differs between $1 and HEAD, else `false`. mobile-ios.yml uses it to skip a
# 40-minute Mac job on PRs that only edit JavaScript or bump a package with no
# iOS code. When in doubt (bad base, failed install) it prints `true`.
#
# Run it from an installed checkout. It installs $1 into a temporary worktree.
set -uo pipefail

base="${1:-}"
decide() { echo "iPhone check: $2" >&2; echo "$1"; exit 0; }

git rev-parse -q --verify "$base^{commit}" >/dev/null 2>&1 || decide true "no base commit"

# Not in the fingerprint: it reads installed packages by version, so a local
# patch doesn't show, and it reads only the config plugin of our own module.
# fixtures.ts and other stub data are left to the nightly run.
direct=$(git diff --name-only "$base" HEAD -- \
  patches apps/mobile/modules apps/mobile/eas.json apps/mobile/e2e/ios-smoke \
  .github/workflows/mobile-ios.yml \
  scripts/ci-ios-native-changed.sh scripts/ci-ios-fingerprint.cjs) || decide true "diff failed"
[ -z "$direct" ] || decide true "changed: $(echo "$direct" | xargs)"

here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'git worktree remove --force "$tmp/base" >/dev/null 2>&1; rm -rf "$tmp"' EXIT
git worktree add -q --detach "$tmp/base" "$base" >&2 || decide true "no worktree for the base"
(cd "$tmp/base" && pnpm install --frozen-lockfile --ignore-scripts) >&2 || decide true "the base did not install"

old=$(node "$here/ci-ios-fingerprint.cjs" "$tmp/base/apps/mobile") || decide true "no fingerprint for the base"
new=$(node "$here/ci-ios-fingerprint.cjs" "$PWD/apps/mobile") || decide true "no fingerprint for this commit"
[ -n "$old" ] && [ "$old" = "$new" ] && decide false "same native code ($new)"
decide true "native code differs ($old, now $new)"
