# Working on Showbook

Getting it running on your machine, the commands you'll use, and how the
code is laid out. The rules for changes and pull requests are in
[CLAUDE.md](../CLAUDE.md). Putting it on a server is in
[self-hosting.md](self-hosting.md).

## What you need

- Docker
- Node 22.12+
- pnpm 9+ (`corepack enable` picks up the pinned version)

## Quick start

```bash
git clone https://github.com/ethanasm/showbook.git && cd showbook
cp apps/web/.env.example apps/web/.env.local   # for `pnpm dev` outside Docker
cp apps/web/.env.example .env.dev              # for the dev compose
pnpm install
pnpm dev:up                                    # docker compose up -d (loopback only)
pnpm dev:db:migrate
open http://localhost:3001                     # https:// once infra/certs holds a certificate
```

Sign-in uses Google OAuth, so set `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET` in the env file and add
`<NEXTAUTH_URL>/api/auth/callback/google` to that client's redirect URIs.
The template sets `NEXTAUTH_URL` to `https://localhost:3001`; create the
local certificate with the steps in
[`infra/certs/README.md`](../infra/certs/README.md). The API keys
can stay blank; the features that use them won't work. For photo uploads
without R2, set `MEDIA_STORAGE_MODE=local`. Run
`pnpm dev:db:prepare:e2e` once before the integration or Playwright tests.

The dev compose hardcodes the dev postgres credentials, so `.env.dev`
doesn't need `DATABASE_URL` or `POSTGRES_PASSWORD`. Both env files are
gitignored.

## Commands

```bash
# Development
pnpm dev                # Start Next.js dev server (no Docker — reads apps/web/.env.local)
pnpm dev:up             # docker compose up -d (reads .env.dev, dev mode)
pnpm dev:down           # docker compose down
pnpm dev:build          # Rebuild dev images and start
pnpm dev:logs           # Tail web container logs

# Build / lint
pnpm build              # Production build of the web app (also runs inside the prod image)
pnpm lint               # ESLint across the apps and packages
pnpm typecheck          # tsc across the apps and packages

# Production (Docker only)
pnpm prod:up            # Pull the published web image and start
pnpm prod:up:build      # Build the image from this checkout and start
pnpm prod:down          # Stop prod services
pnpm prod:logs          # Tail prod web container logs
pnpm prod:db:migrate    # Run drizzle migrations against the prod DB (bundled migrator inside the web container)
pnpm prod:pull          # Pull the web image without restarting it (deploy step 1)
pnpm prod:db:migrate:pre # Run the pulled image's migrator in a one-off container, before `prod:up` swaps the running one
pnpm prod:tools <cmd>   # Run a one-off workspace script against prod in a locally built full-source container
pnpm prod:query         # Run a read-only query against prod via /api/admin/sql (see operations.md)

# Verify / test
pnpm verify             # build + lint + typecheck + unit tests + pnpm audit, with status summary
pnpm verify:e2e         # verify + Playwright e2e (also: RUN_E2E=1 pnpm verify)
pnpm verify:coverage    # build + lint + typecheck + unit + integration + merged coverage (CI gate; 80% line/branch/function)
pnpm test:unit          # Unit tests across all packages
pnpm test:integration   # Integration tests against the isolated showbook_e2e DB
pnpm test:journey       # Save-and-come-back tests against a real server, database and worker (docs/specs/journey-tests.md)
pnpm test:journey:plans # The same with Free, Pass and Pro switched on
pnpm test:e2e           # Prepare showbook_e2e and run Playwright on port 3003

# Email + DB
pnpm email:smoke        # Render the daily digest with sample data to /tmp/showbook-digest.html
pnpm email:preview      # react-email dev server (localhost:3030, hot reload)
pnpm dev:db:generate    # Generate Drizzle migrations
pnpm dev:db:migrate     # Run dev DB migrations against showbook
pnpm dev:db:prepare:e2e # Reset/migrate the isolated showbook_e2e DB
pnpm dev:db:studio      # Open Drizzle Studio

# README gallery
pnpm screenshots:readme # Retake docs/screenshots (needs the dev Postgres)
pnpm screenshots:store  # Take the App Store and Google Play pictures, into /tmp/showbook-store
```

## Built with

- **Web:** Next.js 15 (App Router) — see [`apps/web/CLAUDE.md`](../apps/web/CLAUDE.md)
- **Mobile:** Expo SDK 58 + Expo Router (React Native) — see [`apps/mobile/CLAUDE.md`](../apps/mobile/CLAUDE.md)
- **Language:** TypeScript
- **Database:** PostgreSQL + Drizzle ORM
- **API:** tRPC
- **Background Jobs:** pg-boss
- **LLM:** Groq (chat-mode Add, ticket emails and PDFs, playbill casts, festival posters, flyers, venue calendar pages, daily digest intro)
- **Data Sources:** Ticketmaster Discovery API, setlist.fm, Google Places (Nominatim as the geocoding fallback), Wikidata, iTunes song previews, venue calendar pages and websites
- **Imports:** Apple Music (library artists), Gmail bulk scan, ticket emails forwarded to a private address, PDF tickets (website), Apple Wallet tickets (iPhone), Ticketmaster links, setlist.fm attended (past shows)
- **Playlists:** Apple Music
- **Auth:** Google and Apple sign-in (Auth.js)
- **Media:** Cloudflare R2
- **Monorepo:** Nx + pnpm

## Project structure

```
showbook/
├── apps/
│   ├── web/                  # Next.js 15 (App Router) — see apps/web/CLAUDE.md
│   └── mobile/               # Expo + Expo Router — see apps/mobile/CLAUDE.md
├── packages/
│   ├── db/                   # Drizzle schema + migrations
│   ├── api/                  # tRPC routers
│   ├── jobs/                 # pg-boss job handlers (incl. daily digest)
│   ├── emails/               # react-email templates (DailyDigest)
│   ├── scrapers/             # Venue calendar page scraper (page fetch + LLM)
│   ├── observability/        # pino logger + Langfuse LLM-trace wrapper
│   ├── mcp/                  # MCP server + OAuth for Claude and other MCP clients
│   └── shared/               # Types, constants, utils
├── scripts/                  # verify.sh and other workspace scripts
├── docs/                     # Project docs
│   ├── specs/                #   Project specifications (see operations.md for runbook)
│   ├── design/               #   Hi-fi prototypes
│   ├── GUARDRAILS.md         #   Operational guardrails
│   └── SECURITY.md           #   Security policy
├── infra/                    # Docker compose files + local TLS certs
│   ├── docker-compose.yml
│   ├── docker-compose.prod.yml
│   ├── docker-compose.e2e.yml  # long-lived backend for the Android e2e runs
│   ├── docker-compose.paytest.yml  # test purchases, see specs/operations/payment-test-copy.md
│   ├── email-worker/         #   Cloudflare Email Worker for ticket forwarding
│   ├── alert-worker/         #   Cloudflare Email Worker: alert emails start a Claude run
│   └── certs/                #   gitignored mkcert TLS for HTTPS dev
└── nx.json
```

All logging and LLM tracing routes through `@showbook/observability` —
`console.*` is disallowed, see [`CLAUDE.md`](../CLAUDE.md) for the conventions.

## Mobile app

The Expo app at [`apps/mobile/`](../apps/mobile) mirrors the web app's
features. It authenticates against the web backend
via the `POST /api/auth/mobile-token` bridge, then talks to the same
`@showbook/api` tRPC routers as the web client.

```bash
pnpm mobile:start       # Metro bundler for the development client
pnpm mobile:ios         # build + install iOS development client
pnpm mobile:android     # build + install Android development client
pnpm mobile:ios:go      # Expo Go only; Google sign-in will not work
pnpm mobile:android:go  # Expo Go only; Google sign-in will not work
pnpm mobile:typecheck
pnpm mobile:lint
pnpm mobile:test
pnpm mobile:web:build   # export the web bundle the browser tests use
pnpm mobile:web:test    # Playwright tests against that bundle
pnpm mobile:e2e:ios     # Maestro flows on a local iOS simulator
pnpm mobile:e2e:dry     # Dry-run Maestro flows (no device)
pnpm mobile:trust-localhost-cert  # one-time iOS sim cert trust for https://localhost:3001
```

Set `EXPO_PUBLIC_API_URL` to `https://localhost:3001` for an iOS
simulator pointed at the local web stack with the dev cert, or to a
LAN/tunnel URL for a physical device. Google sign-in requires the development client or a
signed native build; Expo Go uses an `exp://...` redirect URI that
Google rejects. Build / submit / push-notification follow-ups live in
[`docs/specs/mobile-deployment.md`](specs/mobile-deployment.md)
and the knowledge vault (`brain/projects/showbook/plans/planned-improvements.md`).

## CI workflows

- [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) — runs `pnpm verify:coverage` on every push and PR to `main`, split into parallel jobs (build + lint + typecheck + journey tests, unit, two integration jobs) that a final `Verify + Coverage` job merges; merges are blocked below the 80% line/branch/function threshold (web scope + `apps/mobile/lib/**` scoped independently). When `apps/mobile`, `packages/shared`, the lockfile, `.npmrc` or `ci.yml` changes (on `main`, since the last green run), it also exports the Expo web bundle and runs the mobile Playwright specs (`apps/mobile/web-tests`) against it; a failure there fails CI and holds back the deploy. Draft PRs skip all browser tests (these and the web e2e shards); marking the PR ready runs them. A push to `main` whose files are exactly what a passed PR run tested skips the tests, builds the prod image and warms the dependency caches (`scripts/ci-reuse-pr-result.sh`; the mobile specs still run if an earlier app change never passed on `main`); the skipped jobs show as "skipped" on that run.
- [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) — redeploys the prod box on a green `main` via a self-hosted runner. It migrates with the new image before swapping the running container, so migrations must be additive (the previous image runs against the new schema for a few seconds); split a drop or rename across two deploys. Setup in [`operations.md`](specs/operations.md).
- [`.github/workflows/mobile-e2e.yml`](../.github/workflows/mobile-e2e.yml) — Android Maestro smoke layer on `apps/mobile/**` changes (label-gated on PRs, scheduled on `main`).
- [`.github/workflows/mobile-ios.yml`](../.github/workflows/mobile-ios.yml) — builds the iOS app with Xcode 27 and launches it on an iOS 26 and an iOS 27 simulator against stubbed data, nightly and on ready PRs whose native code differs from `main` (`scripts/ci-ios-native-changed.sh`). A separate preview build saves shows on iOS 26 against a real server ([`journey-tests.md`](specs/journey-tests.md#on-an-iphone)). When the shared native inputs match, edits to `e2e/ios-smoke` run both launch checks and edits to `e2e/ios-journey` or `native-preview` run the real-server check. Changes to both, uncertain comparisons and nightly runs keep all three checks.
- [`.github/workflows/mobile-deploy.yml`](../.github/workflows/mobile-deploy.yml) — after a green `main`, sends JavaScript-only mobile changes over the air to preview builds. Changes that need a new native build wait for approval (once the `mobile-release` environment has a required reviewer), then bump the version, build with EAS and go to the stores' test tracks. See [`mobile-deployment.md`](specs/mobile-deployment.md).
- [`.github/workflows/prune-ghcr.yml`](../.github/workflows/prune-ghcr.yml) — weekly, deletes old web images, keeping the newest 25.
- [`.github/workflows/prune-backups.yml`](../.github/workflows/prune-backups.yml) — daily on the host that takes the deploys, deletes pre-migration database dumps 15 days or older (the privacy policy promises backups are gone within 30 days, and disk snapshots keep them about a week longer).
- [`.github/workflows/uptime.yml`](../.github/workflows/uptime.yml) — every 15 minutes, a GitHub-hosted runner requests `/api/health/ready` on the prod hostname and fails if it isn't 200 after two minutes of retries. GitHub emails the failed run to the repo owner, which is the only alert that still works when the prod box itself is down. Override the URL with the `UPTIME_URL` repository variable.
