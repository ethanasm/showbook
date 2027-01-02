#!/usr/bin/env bash
# Compare $1 with HEAD from an installed checkout. Print true if either iPhone
# check is needed, or with --jobs print both decisions for GitHub Actions.
# Uncertain comparisons run both builds.
set -uo pipefail

base="${1:-}"
mode="${2:-}"
decide() {
  echo "iPhone check: $3" >&2
  if [[ "$mode" == --jobs ]]; then
    printf 'launch=%s\njourney=%s\n' "$1" "$2"
  elif [[ "$1" == true || "$2" == true ]]; then
    echo true
  else
    echo false
  fi
  exit 0
}
both() { decide true true "$1"; }

git rev-parse -q --verify "$base^{commit}" >/dev/null 2>&1 || both "no base commit"

# The fingerprint reads installed packages by version, so a local patch
# doesn't show, and it reads only the config plugin of our own module.
changed() { git diff --no-renames --name-only "$base" HEAD -- "$@"; }
direct=$(changed patches apps/mobile/modules apps/mobile/eas.json \
  .github/workflows/mobile-ios.yml \
  scripts/ci-ios-native-changed.sh scripts/ci-ios-fingerprint.cjs) || both "diff failed"
[ -z "$direct" ] || both "shared input changed"

# Only the real-server job prepares the widget and notification preview.
# Compare both sides of moves and keep checking for shared changes below.
launch=false
journey=false
smoke=$(changed apps/mobile/e2e/ios-smoke) || both "launch diff failed"
preview=$(changed apps/mobile/e2e/ios-journey apps/mobile/native-preview) || both "journey diff failed"
[ -z "$smoke" ] || launch=true
[ -z "$preview" ] || journey=true
if [[ "$launch" == true && "$journey" == true ]]; then
  both "both checks changed"
fi

# A lockfile refresh can independently move the tools that generate the Xcode
# project or compile the bundle. An unreadable lockfile is not an empty list.
build_tools() {
  git show "$1:pnpm-lock.yaml" |
    awk -v tool="^  '?(@expo/|@react-native/|expo-modules-|hermes-|babel-preset-expo@)[^(]*:$" '$0 ~ tool' | sort -u
}
old_tools=$(build_tools "$base") || both "cannot read base lockfile"
new_tools=$(build_tools HEAD) || both "cannot read head lockfile"
[ "$old_tools" = "$new_tools" ] || both "iOS build tools changed in pnpm-lock.yaml"

here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d) || both "cannot create temporary directory"
trap 'git worktree remove --force "$tmp/base" >/dev/null 2>&1; rm -rf "$tmp"' EXIT
git worktree add -q --detach "$tmp/base" "$base" >&2 || both "no worktree for the base"
(cd "$tmp/base" && pnpm install --frozen-lockfile --ignore-scripts) >&2 || both "the base did not install"

old=$(node "$here/ci-ios-fingerprint.cjs" "$tmp/base/apps/mobile") || both "no fingerprint for the base"
new=$(node "$here/ci-ios-fingerprint.cjs" "$PWD/apps/mobile") || both "no fingerprint for this commit"
[ -n "$old" ] && [ "$old" = "$new" ] || both "native code differs or fingerprint missing"
decide "$launch" "$journey" "same native code ($new)"
