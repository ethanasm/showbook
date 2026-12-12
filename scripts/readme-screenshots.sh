#!/usr/bin/env bash
# Regenerate the README screenshot gallery in docs/screenshots/.
#
#   pnpm screenshots:readme
#
# Needs the dev Postgres (showbook-dev-db, port 5433) running. Everything
# else is self-contained: it resets and migrates the showbook_e2e database,
# builds the web app and runs the opt-in web spec against `next start` on
# port 3003, exports the Expo web bundle and runs the opt-in mobile spec on
# port 4391, then converts the PNGs to WebP. Both Playwright runs start and
# stop their own servers. Data is fixture-only (the e2e seed plus mocked
# tRPC on mobile). See docs/specs/VERIFICATION.md.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

RAW_DIR="$(mktemp -d "${TMPDIR:-/tmp}/showbook-readme-shots.XXXXXX")"
trap 'rm -rf "$RAW_DIR"' EXIT

export E2E_DATABASE_URL="${E2E_DATABASE_URL:-postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e}"
export TEST_DATABASE_NAME=showbook_e2e
export README_SCREENSHOTS=1
export README_SCREENSHOTS_DIR="$RAW_DIR"

echo "==> Preparing the showbook_e2e database"
pnpm dev:db:prepare:e2e

echo "==> Building the web app"
pnpm build

echo "==> Capturing web screenshots (next start on :3003)"
(
  cd apps/web
  CI=true PLAYWRIGHT_PORT=3003 PLAYWRIGHT_WORKERS=1 \
    pnpm exec playwright test tests/readme-screenshots.spec.ts --project=desktop-dark
)

echo "==> Exporting the Expo web bundle"
pnpm mobile:web:build

echo "==> Capturing mobile screenshots (static server on :${MOBILE_WEB_PORT:-4391})"
(
  cd apps/mobile
  CI=true MOBILE_WEB_PORT="${MOBILE_WEB_PORT:-4391}" \
    pnpm exec playwright test --config=playwright.config.ts web-tests/readme-screenshots.spec.ts
)

echo "==> Converting to WebP"
node scripts/readme-screenshots-webp.mjs "$RAW_DIR" docs/screenshots

ls -l docs/screenshots/*.webp
du -ch docs/screenshots/*.webp | tail -1
