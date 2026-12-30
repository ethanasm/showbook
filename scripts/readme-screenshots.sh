#!/usr/bin/env bash
# Regenerate the README screenshot gallery in docs/screenshots/.
#
#   pnpm screenshots:readme
#   pnpm screenshots:store [output dir]
#
# The second captures the App Store and Google Play screenshots instead, from
# the same account, into /tmp/showbook-store unless told otherwise. They are
# uploaded in the store consoles and not committed.
#
# Needs the dev Postgres (showbook-dev-db, port 5433) running and network
# access to Wikimedia Commons, where every photo in the screenshots comes
# from; set README_PHOTOS_DIR to keep the downloads for the next run, since
# Commons soon answers 429. It resets and migrates the showbook_e2e database, starts one web
# server on port 3003 (next dev, as the local e2e suite does, so uploaded
# photos are served from public/media-uploads), runs the web spec, which
# seeds the account and captures the web screens, then runs the mobile spec
# against the Expo web bundle with its API calls forwarded to that same
# server. PNGs are converted to WebP. See docs/specs/VERIFICATION.md.
#
# External API keys are blanked for the server so a run never calls
# Ticketmaster, setlist.fm, Google Places, Groq or Spotify: the screens
# show exactly the fixture data and nothing a live lookup returned that day.
# Apple Music and Sign in with Apple get a throwaway signing key, made for the
# run, so their buttons show; Apple would refuse it, and no screen calls Apple
# before a tap. The store run leaves Apple Music off: the listing doesn't show it.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

MODE="${1:-readme}"
STORE_DIR="${2:-/tmp/showbook-store}"
PORT=3003
RAW_DIR="$(mktemp -d "${TMPDIR:-/tmp}/showbook-readme-shots.XXXXXX")"
SERVER_LOG="$RAW_DIR/server.log"
SERVER_PID=""
cleanup() {
  local status=$?
  if [ "$status" -ne 0 ] && [ -f "$SERVER_LOG" ]; then
    cp "$SERVER_LOG" "${TMPDIR:-/tmp}/showbook-readme-server.log"
    echo "Server log kept at ${TMPDIR:-/tmp}/showbook-readme-server.log" >&2
  fi
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    pkill -f "next dev --port $PORT" 2>/dev/null || true
  fi
  rm -rf "$RAW_DIR"
}
trap cleanup EXIT

export E2E_DATABASE_URL="${E2E_DATABASE_URL:-postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e}"
export TEST_DATABASE_NAME=showbook_e2e
export README_SCREENSHOTS=1
export README_SCREENSHOTS_DIR="$RAW_DIR"
# Absolute, because the two specs run in different folders.
if [ -n "${README_PHOTOS_DIR:-}" ]; then
  mkdir -p "$README_PHOTOS_DIR"
  README_PHOTOS_DIR="$(cd "$README_PHOTOS_DIR" && pwd)"
  export README_PHOTOS_DIR
fi

# Playwright also starts its Apple Music stand-in, on the web port plus 1000.
for port in "$PORT" "$((PORT + 1000))"; do
  if lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "Port $port is already in use; stop that server first." >&2
    exit 1
  fi
done

echo "==> Preparing the showbook_e2e database"
pnpm dev:db:prepare:e2e
# Local-mode media uploads from earlier runs (and from any local-mode e2e or
# dev session) are cleared so the gallery only holds this run's photos.
rm -rf apps/web/public/media-uploads/showbook

APPLE_TEST_KEY="$(openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 | base64 | tr -d '\n')"
APPLE_MUSIC_TEST_KEY="$APPLE_TEST_KEY"
[ "$MODE" != store ] || APPLE_MUSIC_TEST_KEY=

echo "==> Starting the web server on :$PORT"
(
  cd apps/web
  TICKETMASTER_API_KEY= SETLISTFM_API_KEY= GROQ_API_KEY= GOOGLE_PLACES_API_KEY= \
  SPOTIFY_CLIENT_ID= SPOTIFY_CLIENT_SECRET= RESEND_API_KEY= AXIOM_TOKEN= \
  LANGFUSE_SECRET_KEY= LANGFUSE_PUBLIC_KEY= \
  APPLE_MUSIC_TEAM_ID=README0000 APPLE_MUSIC_KEY_ID=README0000 \
  APPLE_MUSIC_PRIVATE_KEY="$APPLE_MUSIC_TEST_KEY" \
  APPLE_TEAM_ID=README0000 APPLE_KEY_ID=README0000 \
  APPLE_PRIVATE_KEY="$APPLE_TEST_KEY" APPLE_WEB_CLIENT_ID=dev.showbook.readme \
  MEDIA_STORAGE_MODE=local WIKIDATA_ENRICHMENT_DISABLED=1 PLAYWRIGHT_PORT=$PORT \
    exec pnpm dev:e2e
) >"$SERVER_LOG" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 90); do
  curl -skf -o /dev/null "https://localhost:$PORT/api/health/live" && break
  kill -0 "$SERVER_PID" 2>/dev/null || break
  sleep 2
done
curl -skf -o /dev/null "https://localhost:$PORT/api/health/live" || {
  echo "Web server did not come up; last log lines:" >&2
  tail -40 "$SERVER_LOG" >&2
  exit 1
}

echo "==> Seeding the account and capturing web screenshots"
(
  cd apps/web
  PLAYWRIGHT_PORT=$PORT PLAYWRIGHT_WORKERS=1 PLAYWRIGHT_REUSE_SERVER=1 \
    pnpm exec playwright test tests/readme-screenshots.spec.ts --project=desktop-dark --no-deps \
    $([ "$MODE" = store ] && echo "--grep home") # any one test seeds the account
)

echo "==> Exporting the Expo web bundle"
pnpm mobile:web:build

echo "==> Capturing mobile screenshots (static server on :${MOBILE_WEB_PORT:-4391})"
(
  cd apps/mobile
  CI=true MOBILE_WEB_PORT="${MOBILE_WEB_PORT:-4391}" README_WEB_URL="https://localhost:$PORT" \
    pnpm exec playwright test --config=playwright.config.ts "web-tests/$MODE-screenshots.spec.ts" \
    $([ "$MODE" = store ] && echo "--workers=4")
)

if [ "$MODE" = store ]; then
  mkdir -p "$STORE_DIR"
  cp "$RAW_DIR"/store-*.png "$STORE_DIR/"
  ls -l "$STORE_DIR"
  exit 0
fi

echo "==> Converting to WebP"
node scripts/readme-screenshots-webp.mjs "$RAW_DIR" docs/screenshots

echo "==> Refreshing photo credits"
node scripts/readme-screenshots-credits.mjs

ls -l docs/screenshots/*.webp
du -ch docs/screenshots/*.webp | tail -1
