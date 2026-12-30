#!/usr/bin/env bash
# Runs first on a push to main. Decides which test jobs that push needs and
# prints `tests=` and `mobile=` lines for $GITHUB_OUTPUT.
#
# Every PR run, except a draft's, uploads an artifact named after the git tree it checked out
# (the PR merged into main). If main now has exactly that tree and the PR's
# whole run passed, main would only repeat it, so `tests=false`. If main moved
# in between, the trees differ and everything runs. Runs from forks don't
# count. Any lookup error means the tests run.
#
# The mobile browser tests are decided separately, because a PR skips them
# when it didn't touch the app. After a mobile change fails on main, a later
# web-only PR passes without them; main must still run them then, or it would
# go green and mobile-deploy would ship the broken bundle. So they are skipped
# only if the PR run did run them, or nothing they cover changed since main's
# last green run.
#
# Needs GH_TOKEN with actions:read, and GITHUB_REPOSITORY.
set -uo pipefail

tree=$(git rev-parse 'HEAD^{tree}')
api="repos/$GITHUB_REPOSITORY/actions"

# Prints the id of a passed PR run in this repository that uploaded
# artifact $1, or nothing.
passed_run() {
  local ids id
  ids=$(gh api "$api/artifacts?name=$1&per_page=20" --jq '.artifacts[]
    | select(.expired | not)
    | .workflow_run
    | select(.head_repository_id == .repository_id)
    | .id') || return 0
  for id in $ids; do
    if [ "$(gh api "$api/runs/$id" --jq '[.conclusion, .event, .path] | join(" ")')" = \
      "success pull_request .github/workflows/ci.yml" ]; then
      echo "$id"
      return 0
    fi
  done
}

run=$(passed_run "tested-tree-$tree")
mobile_run=$(passed_run "tested-tree-mobile-$tree")
echo "Tree $tree: tests passed in run ${run:-none}, mobile tests in run ${mobile_run:-none}" >&2

if [ -n "$run" ]; then echo "tests=false"; else echo "tests=true"; fi

if [ -n "$mobile_run" ]; then
  echo "mobile=false"
else
  base=$(gh api "$api/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=1" \
    --jq '.workflow_runs[0].head_sha // ""') || base=""
  if [ -n "$base" ]; then git fetch --quiet --depth=1 origin "$base" || base=""; fi
  echo "Mobile base: ${base:-none}" >&2
  echo "mobile=$("$(dirname "$0")/ci-mobile-changed.sh" "$base")"
fi
