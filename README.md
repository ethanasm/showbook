# Showbook

Personal tracker for live shows: concerts, theatre, comedy and festivals. It predicts setlists for upcoming concerts, finds your tickets in Gmail, turns setlists into Apple Music playlists, and tells you when venues and artists you follow announce a show. Self-hosted, with a web app and native apps for iPhone, iPad and Android.

<p align="center">
  <img src="docs/screenshots/web-home-dark.webp" width="860" alt="Showbook web Home in dark mode: a ticket-style Next up card for Mitski at Radio City Music Hall in 16 days with seat and price, three more ticketed shows, and the most recent shows attended">
</p>

## What you can do with it

The screenshots below are one made-up New Yorker's account, about eighteen months of shows. Photos are from Wikimedia Commons ([credits](docs/screenshots/CREDITS.md)).

### Keep a logbook of every show

Add a show by searching Ticketmaster, letting Showbook find the ticket in Gmail, forwarding the ticket email, or describing it in chat. Past shows can come over from setlist.fm in one go. Each one keeps its seat, price, setlist, notes and your own photos, and the stats add up as you go: shows by month, money spent, the venues you keep going back to and the artists you've seen most.

<p align="center">
  <img src="docs/screenshots/web-stats-light.webp" width="425" alt="Showbook web Shows stats in light mode: 33 shows, money spent, 17 venues and 24 artists, a shows-by-month chart for 2026, and breakdowns by kind, most frequented venue and most seen artist">
  <img src="docs/screenshots/web-show-media-dark.webp" width="425" alt="Showbook web show page in dark mode for Fontaines D.C. at Brooklyn Paramount, open on the Media tab with photos of the band from the show">
</p>

### Know what they'll play

For an upcoming concert Showbook predicts the setlist from the tour's recent setlist.fm history, says how confident it is, hides it behind a spoiler blur until you ask, and builds an Apple Music playlist in show order. After the show, the real setlist lands on the show page, songs you're hearing for the first time are marked, and the artist page counts every song you've heard live.

<p align="center">
  <img src="docs/screenshots/web-predicted-setlist-light.webp" width="425" alt="Showbook web show page in light mode for Mitski at Radio City Music Hall in 16 days, open on the Setlist tab: a confident predicted setlist from 12 recent shows on The Land Is Inhospitable Tour, with how many of those shows played each song, and a hype playlist card for Apple Music">
  <img src="docs/screenshots/web-artist-dark.webp" width="425" alt="Showbook web artist page in dark mode for Fontaines D.C.: two shows seen, an upcoming announced show at Forest Hills Stadium, the songs heard live ranked by count, and media from past shows">
</p>

### Find the next one

Follow venues and artists, and Discover lists what they've just announced, with on-sale and presale dates and one tap to start watching a show. Filter the list by venue, artist or region. Most listings come from Ticketmaster; for a venue that isn't on it, an admin can point Showbook at the venue's own calendar page. The map puts every show you've been to in one place.

<p align="center">
  <img src="docs/screenshots/web-discover-light.webp" width="425" alt="Showbook web Discover in light mode: newly announced shows at followed venues and by followed artists, with Venue, Artist and Region filters, including Waxahatchee at Webster Hall (sold out), Caroline Polachek at Brooklyn Paramount (on sale) and Clairo at Radio City Music Hall (presale)">
  <img src="docs/screenshots/web-map-dark.webp" width="425" alt="Showbook web Map in dark mode: past shows plotted across Manhattan, Brooklyn and Queens, colored by kind, with bigger circles for venues visited more often">
</p>
<p align="center">
  <img src="docs/screenshots/web-venues-dark.webp" width="425" alt="Showbook web Venues in dark mode: venue photos with past and upcoming show counts, and the venues being followed">
  <img src="docs/screenshots/web-artists-light.webp" width="425" alt="Showbook web Artists in light mode: artist photos with past and upcoming shows, first and last seen dates, and follow buttons">
</p>

### Take it with you

The native app for iPhone, iPad and Android has the same features and works offline once your shows have synced.

<table align="center">
  <tr>
    <td><img src="docs/screenshots/iphone-home-dark.webp" width="170" alt="Showbook iPhone Home in dark mode: Next up ticket for Mitski at Radio City Music Hall in 16 days, upcoming shows and recently attended"></td>
    <td><img src="docs/screenshots/iphone-show-detail-dark.webp" width="170" alt="Showbook iPhone show detail in dark mode for Fontaines D.C. at Brooklyn Paramount, 10 days ago, with price, seat, lineup and Setlist, Media and Notes tabs"></td>
    <td><img src="docs/screenshots/ipad-shows-light.webp" width="525" alt="Showbook iPad Shows split view in light mode: the past-shows timeline beside the Fontaines D.C. show open on its confirmed 15-song setlist with play buttons and an Apple Music playlist card"></td>
  </tr>
</table>

## Tech Stack

- **Web:** Next.js 15 (App Router) — see [`apps/web/CLAUDE.md`](apps/web/CLAUDE.md)
- **Mobile:** Expo SDK 58 + Expo Router (React Native) — see [`apps/mobile/CLAUDE.md`](apps/mobile/CLAUDE.md)
- **Language:** TypeScript
- **Database:** PostgreSQL + Drizzle ORM
- **API:** tRPC
- **Background Jobs:** pg-boss
- **LLM:** Groq (chat-mode Add, ticket emails and PDFs, playbill casts, festival posters, venue calendar pages, daily digest intro)
- **Data Sources:** Ticketmaster Discovery API, setlist.fm, Google Places (Nominatim as the geocoding fallback), Wikidata, iTunes song previews, venue calendar pages
- **Imports:** Apple Music (library artists), Gmail bulk scan, ticket emails forwarded to a private address, setlist.fm attended (past shows)
- **Playlists:** Apple Music
- **Auth:** Google and Apple sign-in (Auth.js)
- **Media:** Cloudflare R2
- **Monorepo:** Nx + pnpm

## Prerequisites

- Docker
- Node 22.12+
- pnpm 9+ (`corepack enable` picks up the pinned version)

## Quick Start (development)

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
[`infra/certs/README.md`](infra/certs/README.md). The API keys
can stay blank; the features that use them won't work. For photo uploads
without R2, set `MEDIA_STORAGE_MODE=local`. Run
`pnpm dev:db:prepare:e2e` once before the integration or Playwright tests.

The dev compose hardcodes the dev postgres credentials, so `.env.dev`
doesn't need `DATABASE_URL` or `POSTGRES_PASSWORD`. Both env files are
gitignored.

## Production deployment

The prod path uses a separate compose with a sealed image (no source
bind-mounts), runs Next.js with `NODE_ENV=production`, and binds web +
Postgres to `127.0.0.1` so only loopback (e.g. cloudflared) can reach
them.

```bash
cp apps/web/.env.example .env.prod
# then in .env.prod:
#   - comment out DATABASE_URL
#   - set POSTGRES_PASSWORD ($(openssl rand -hex 32)); it goes into a URL, so no / or +
#   - set AUTH_SECRET ($(openssl rand -base64 48))
#   - set TOKEN_KEY ($(openssl rand -hex 32)); it encrypts stored music and Apple sign-in tokens
#   - set NEXTAUTH_URL to your Cloudflare Tunnel hostname
#     (and add it to your Google OAuth client's redirect URIs as
#      <NEXTAUTH_URL>/api/auth/callback/google and /api/gmail/callback)
#   - set AUTH_ALLOWED_EMAILS and/or AUTH_ALLOWED_DOMAINS
#   - set real API keys, leave ENABLE_TEST_ROUTES unset

pnpm prod:up:build        # build the image from this checkout and start
pnpm prod:db:migrate      # apply migrations against the prod DB (run once after up)
pnpm prod:logs            # tail web logs
pnpm prod:down            # stop
```

`pnpm prod:up` pulls `ghcr.io/ethanasm/showbook-web` instead of building;
the project's own deploy uses it.

Operator runbook — self-hosted runner / continuous deployment, querying
the prod DB from another machine via `/api/admin/sql`, and the dev/prod
port + volume layout — lives in
[`docs/specs/operations.md`](docs/specs/operations.md).

## Environment Variables

See [`apps/web/.env.example`](apps/web/.env.example) for the full template with
defaults and inline notes. The groups are:

- **Auth** — `NEXTAUTH_URL`, `AUTH_SECRET`, `TOKEN_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`; the prod server refuses to start without them. The mobile app also needs `GOOGLE_OAUTH_MOBILE_AUDIENCES`. Self-hosters should also set `AUTH_ALLOWED_EMAILS` and/or `AUTH_ALLOWED_DOMAINS` (comma-separated) to gate sign-in. Both unset = open sign-up, up to `SHOWBOOK_MAX_USERS` accounts (default 100; existing accounts always pass). Optionally set `ADMIN_EMAILS` (comma-separated) to grant access to the in-app Admin tab; closed by default. Sign in with Apple appears once `APPLE_TEAM_ID`, `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY` (the `.p8` file as one base64 line) are set, with `APPLE_WEB_CLIENT_ID` / `APPLE_APP_CLIENT_ID` for the Services ID and bundle id; the Services ID's return URL is `<NEXTAUTH_URL>/api/auth/callback/apple`. Google and Apple sign-ins with the same verified address share one account. `SHOWBOOK_DEMO_ENABLED=1` (off by default) adds "Try the demo" to the sign-in screen: one shared, read-only account anyone can open, allowlist or not ([details](./docs/GUARDRAILS.md#demo-account)).
- **Data sources** — `TICKETMASTER_API_KEY`, `SETLISTFM_API_KEY`, `GROQ_API_KEY`, `GOOGLE_PLACES_API_KEY`. Google Places and Groq are the two paid APIs; every call to either is charged at list price to the calling user's daily meter (next bullet). Places details calls request Essentials fields only ($5 / 1,000) and the nightly photo refresh uses the free IDs-only SKU — see the field-mask cost contract in `packages/api/src/google-places.ts` before adding callers. Set a per-day quota on each Places method in the Google Cloud console as the outside hard stop; recommended numbers are in [`docs/GUARDRAILS.md`](./docs/GUARDRAILS.md).
- **Apple Music (optional)** — `APPLE_MUSIC_TEAM_ID`, `APPLE_MUSIC_KEY_ID` and `APPLE_MUSIC_PRIVATE_KEY` (the `.p8` file as one base64 line: `base64 -w0 AuthKey_XXXX.p8`). Create a Media ID and a key with Media Services enabled in the Apple developer account; no App ID change is needed. All three set → every account can connect Apple Music; any unset or malformed → it is hidden everywhere and the boot log says what is wrong. The API is free. Each user connects their own account and needs an Apple Music subscription.
- **Media (Cloudflare R2)** — `R2_*` plus `MEDIA_*` quotas/limits
- **Email (Resend)** — `RESEND_API_KEY`, `EMAIL_FROM` (unset → digest job logs and skips delivery), `EMAIL_PHYSICAL_ADDRESS` (the postal address in the digest footer, seen by every recipient: a PO box or business address, never a home one; unset shows a placeholder). In production the digest refuses to send while `EMAIL_FROM` is unset or an `example.com` address
- **Legal (optional)** — `LEGAL_CONTACT_EMAIL`, `LEGAL_GOVERNING_LAW` set the contact address + governing law shown on the public `/privacy`, `/terms`, `/account-deletion` and `/support` pages; read per request, so a change needs only a container restart. Unset → the pages say "the operator of this site" and a generic jurisdiction rather than a made-up address
- **Health-check cron (optional)** — `AXIOM_QUERY_TOKEN` (Axiom Personal Access Token with Query capability on `showbook-prod`; unset → axiom-backed checks report "unknown" instead of "ok"). The cron reads from the same dataset prod ships to (`AXIOM_DATASET`, default `showbook-prod` — see [`docs/specs/operations/axiom-map-fields.md`](./docs/specs/operations/axiom-map-fields.md)). The morning summary email is sent to every address in `ADMIN_EMAILS` (the same allowlist that gates the in-app Admin tab); empty/unset → cron still runs and logs to Axiom but no email is sent. Both are optional in dev — the cron no-ops the relevant pieces gracefully.
- **Observability (optional)** — Langfuse and Axiom keys. Langfuse records model, token usage and outcome for every Groq call; for email and PDF-ticket extraction the prompt and response content are masked before they are sent (`packages/observability/src/content-policy.ts`). `prune/nightly` deletes the records after 21 days, as the privacy page promises.
- **Email forwarding (optional)** — `INBOUND_EMAIL_DOMAIN` (the domain or subdomain that receives forwarded ticket mail) and `INBOUND_EMAIL_SECRET` (32+ characters, shared with the Cloudflare Email Worker in `infra/email-worker`). Both unset → the feature is off: `/api/inbound-email` answers 404 and the settings card is hidden. `INBOUND_EMAIL_ADDRESS_MODE` (`subaddress` default, or `catchall` for an apex domain) and `INBOUND_EMAIL_MAILBOX` (default `tickets`) pick the address shape. Setup, including the Cloudflare Email Routing steps: [`docs/specs/operations/email-forwarding.md`](./docs/specs/operations/email-forwarding.md).
- **Per-user guardrails (optional overrides)** — `SHOWBOOK_LLM_CALLS_PER_DAY` (default 50), `SHOWBOOK_BULK_SCAN_PER_HOUR` (default 5), `SHOWBOOK_BULK_SCAN_MESSAGE_CAP` (default 200), `SHOWBOOK_INBOUND_EMAILS_PER_DAY` (default 25 forwarded emails processed per user per day), `SHOWBOOK_INBOUND_EMAIL_MAX_BYTES` (default 5 MiB per forwarded email). See [`docs/GUARDRAILS.md`](./docs/GUARDRAILS.md) for the full list.
- **Cost cap (per user, per day)** — one user can cost the operator at most `SHOWBOOK_USER_DAILY_BUDGET_USD` (default 0.50) per UTC day across every paid API (Google Places + Groq); past it every paid path answers "daily limit reached" until midnight UTC. The meter fails closed: if its Postgres counters cannot be read, paid calls are refused, not waved through. `SHOWBOOK_MAX_USERS` (default 100) is how many accounts the deployment admits, and `SHOWBOOK_SYSTEM_DAILY_BUDGET_USD` (default 2) is the allowance for crons. Both paid APIs also have a daily limit for the whole app, so the worst day costs $4 at the defaults. Groq's is `GROQ_DAILY_USD_LIMIT` (default 1, in dollars; must be above 0, and 0.000001 pauses AI): users, crons and exempt accounts all count toward it, and past it AI features are paused for everyone until midnight UTC. Google Places' is `GOOGLE_PLACES_DAILY_USD_LIMIT` (default 3, same rules): past it Google venue search and venue photos are paused, and venues typed by hand still save. Resend's free plan sends 100 emails a day, so move to a paid plan before getting close to 100 accounts. `SHOWBOOK_COST_EXEMPT_EMAILS` (comma-separated, unset = nobody) lists addresses that skip the daily limits, except the app's Groq and Places limits; set it to the operator's own address in the deployment env and never commit it. Places sub-caps per user per day: `SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY` (100), `SHOWBOOK_PLACES_DETAILS_PER_DAY` (20), `SHOWBOOK_PLACES_PHOTOS_PER_DAY` (20). Ticketmaster is free but one key serves everyone: `SHOWBOOK_TM_DAILY_QUOTA` (5000) minus `SHOWBOOK_TM_CRON_RESERVE` (2000) is what all users together may take in a day, at most `SHOWBOOK_TM_CALLS_PER_USER_PER_DAY` (120, or an even split where a small deployment makes that larger) each. setlist.fm works the same way: `SHOWBOOK_SETLISTFM_DAILY_QUOTA` (1440) minus `SHOWBOOK_SETLISTFM_CRON_RESERVE` (700) is what all users together may take, at most `SHOWBOOK_SETLISTFM_CALLS_PER_USER_PER_DAY` (150) each. `SHOWBOOK_REQUESTS_PER_TEN_MINUTES` (15000) caps one user's API calls of any kind. `SHOWBOOK_LLM_DAILY_BUDGET_USD`, the old all-users LLM ceiling, is no longer read. Design and price table: [`docs/GUARDRAILS.md`](./docs/GUARDRAILS.md).
- **Accounts, Gmail and Spotify access** — an admin (`ADMIN_EMAILS`) manages accounts on the admin page, on web and in the mobile app: approve or un-approve an account (an un-approved account is refused on its next request and no longer counts toward `SHOWBOOK_MAX_USERS`), and switch Spotify and Gmail scan per account. The providers limit how many people an unverified app may serve. Spotify's development mode allows 5 users in total (`SHOWBOOK_SPOTIFY_MAX_USERS`, default 5), so Spotify is **off for every new account** and an admin turns it on; an account that had already connected Spotify when this shipped keeps it. Without the switch the Spotify entry points are hidden and the server refuses them. Apple Music has no such limit and is on for everyone once its key is set. Users can turn either service off for themselves in Settings. A self-hoster who is the only user turns Spotify on for their own account once, on the admin page, and adds each person under User Management in the Spotify developer dashboard. Google allows 100 users on the restricted `gmail.readonly` scope until the app passes verification (`SHOWBOOK_GMAIL_MAX_USERS`, default 100); that is the same as the default account limit, so Gmail scan is on for every new account and the switch only exists to turn it off for one. There is no slack: Google counts everyone who ever granted access. Keep `SHOWBOOK_MAX_USERS` at or under it. The admin page lists each account's spend today against the cap, and the morning health email reports the previous UTC day's total paid-API spend, the top five users and anyone who hit the cap. Details: [`docs/GUARDRAILS.md`](./docs/GUARDRAILS.md).
- **Subscription (optional, off by default)** — `BILLING_MODE=test` makes the whole app need a subscription that charges nothing yet. There is no mode that takes real payments, and test mode is refused on the live database. Without more keys, subscribing changes a pretend subscription. To sell through Stripe's sandbox on the website, set `STRIPE_SECRET_KEY` (a restricted `rk_test_` key; any other kind keeps the subscription off), `REVENUECAT_SECRET_KEY` and `REVENUECAT_STRIPE_PUBLIC_KEY`, plus `STRIPE_WEBHOOK_SECRET` for `/api/billing/webhooks/stripe` (event `checkout.session.completed`, API version `2026-12-16.endive`) and `REVENUECAT_WEBHOOK_AUTH` and `REVENUECAT_WEBHOOK_SIGNING_SECRET` for `/api/billing/webhooks/revenuecat`. `BILLING_MONTHLY_USD` (2.99), `BILLING_YEARLY_USD` (24.99; 0 for no yearly price) and `BILLING_TRIAL_DAYS` (14; 0 for no trial) set the offer, with `_EUR` (3.49, 29.99) and `_GBP` (2.99, 24.99) for the EU and UK, VAT included; each has to match Stripe's. `BILLING_TEST_COUNTRY` (such as `DE`) shows another country's version. Withdrawal emails need `RESEND_API_KEY` and `EMAIL_FROM`, and name `LEGAL_CONTACT_EMAIL`. Accounts created before `BILLING_FREE_BEFORE` (an ISO date, unset by default) have the app free for good. Details: [`docs/GUARDRAILS.md`](./docs/GUARDRAILS.md#subscription).
- **Provider limits to report against (optional)** — `RESEND_DAILY_EMAIL_LIMIT` (default 100), `RESEND_MONTHLY_EMAIL_LIMIT` (3000) and `GROQ_MONTHLY_USD_LIMIT` (50) tell the usage log what 100% means; set one when the account's real limit differs. They only drive the `limit.usage` log lines and the 80% warning, and never refuse a call. The setlist.fm percentage uses `SHOWBOOK_SETLISTFM_DAILY_QUOTA`, and Groq's requests per day need no setting: Groq reports them on every response.
- **Other durable limits** — `SHOWBOOK_ITUNES_LOOKUPS_PER_MINUTE` (default 20) is the deployment-wide iTunes guard matching Apple's per-IP limit. All the durable counters (the spend meters included) live in the `mcpbg_counters` table (auto-created; from `mcp-budget-governor`) and survive restarts — unlike the per-minute rate-limit buckets, which are in-process.

## Project Structure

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
│   ├── email-worker/         #   Cloudflare Email Worker for ticket forwarding
│   ├── alert-worker/         #   Cloudflare Email Worker: alert emails start a Claude run
│   └── certs/                #   gitignored mkcert TLS for HTTPS dev
└── nx.json
```

All logging and LLM tracing routes through `@showbook/observability` —
`console.*` is disallowed, see [`CLAUDE.md`](./CLAUDE.md) for the conventions.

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
```

## CI workflows

- [`.github/workflows/ci.yml`](.github/workflows/ci.yml) — runs `pnpm verify:coverage` on every push and PR to `main`, split into parallel jobs (build + lint + typecheck, unit, two integration jobs) that a final `Verify + Coverage` job merges; merges are blocked below the 80% line/branch/function threshold (web scope + `apps/mobile/lib/**` scoped independently). When `apps/mobile`, `packages/shared`, the lockfile, `.npmrc` or `ci.yml` changes (on `main`, since the last green run), it also exports the Expo web bundle and runs the mobile Playwright specs (`apps/mobile/web-tests`) against it; a failure there fails CI and holds back the deploy. Draft PRs skip all browser tests (these and the web e2e shards); marking the PR ready runs them. A push to `main` whose files are exactly what a passed PR run tested skips the tests, builds the prod image and warms the dependency caches (`scripts/ci-reuse-pr-result.sh`; the mobile specs still run if an earlier app change never passed on `main`); the skipped jobs show as "skipped" on that run.
- [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) — redeploys the prod box on a green `main` via a self-hosted runner. It migrates with the new image before swapping the running container, so migrations must be additive (the previous image runs against the new schema for a few seconds); split a drop or rename across two deploys. Setup in [`operations.md`](docs/specs/operations.md).
- [`.github/workflows/mobile-e2e.yml`](.github/workflows/mobile-e2e.yml) — Android Maestro smoke layer on `apps/mobile/**` changes (label-gated on PRs, scheduled on `main`).
- [`.github/workflows/mobile-ios.yml`](.github/workflows/mobile-ios.yml) — builds the iOS app with Xcode 27 and launches it on an iOS 26 and an iOS 27 simulator against stubbed data, nightly and on ready PRs whose native code differs from `main` (`scripts/ci-ios-native-changed.sh`).
- [`.github/workflows/mobile-deploy.yml`](.github/workflows/mobile-deploy.yml) — after a green `main`, sends JavaScript-only mobile changes over the air to preview builds. Changes that need a new native build wait for approval (once the `mobile-release` environment has a required reviewer), then bump the version, build with EAS and go to the stores' test tracks. See [`mobile-deployment.md`](docs/specs/mobile-deployment.md).
- [`.github/workflows/prune-ghcr.yml`](.github/workflows/prune-ghcr.yml) — weekly, deletes old web images, keeping the newest 25.
- [`.github/workflows/prune-backups.yml`](.github/workflows/prune-backups.yml) — daily on the host that takes the deploys, deletes pre-migration database dumps 15 days or older (the privacy policy promises backups are gone within 30 days, and disk snapshots keep them about a week longer).
- [`.github/workflows/uptime.yml`](.github/workflows/uptime.yml) — every 15 minutes, a GitHub-hosted runner requests `/api/health/ready` on the prod hostname and fails if it isn't 200 after two minutes of retries. GitHub emails the failed run to the repo owner, which is the only alert that still works when the prod box itself is down. Override the URL with the `UPTIME_URL` repository variable.

## Scheduled jobs (cron)

All background work runs as pg-boss cron jobs inside the Next.js process,
registered in [`packages/jobs/src/registry.ts`](packages/jobs/src/registry.ts).
**All times are America/New_York (ET)** — the `SCHEDULE_TZ` the scheduler uses.
The morning health check at 07:00 ET reports the main ones if they didn't fire (see
`SCHEDULED_EXPECTATIONS` in `packages/jobs/src/health-check/checks.ts`).

| Job (queue) | Time (ET) | Cadence | What it does |
|-------------|-----------|---------|--------------|
| `prune/nightly` | 02:00 | Daily | Combined prune sweep, in order: past-dated announcements → orphaned catalog rows (venues/performers/announcements) → orphaned `media_assets`, then drains `media_blob_deletions` (R2 keys queued by a trigger whenever a `media_assets` row is deleted, including account and show deletes), then AI request records older than 21 days at Langfuse. |
| `enrichment/album-metadata-fill` | 02:30 | Daily | Fills Spotify album/track metadata per performer (stalest-first), budget-bounded. |
| `shows/nightly` | 03:00 | Daily | Show state transitions (watching → ticketed → past) and follow-on queueing. |
| `eval/run-daily-backtest` | 03:15 | Daily | Prediction-eval back-test against stored `tour_setlists` (shadow mode). |
| `enrichment/setlist-style-refresh` | 03:30 | Daily | Reclassifies each performer's setlist style from their corpus. |
| `enrichment/setlist-retry` | 04:00 | Daily | Retries failed/incomplete setlist enrichments. |
| `backfill/performer-mbids` | 04:30 | Daily | Resolves missing MusicBrainz IDs (before corpus-fill, which consumes them). |
| `enrichment/setlist-corpus-fill-refresh` | 04:45 | Daily | Refreshes setlist corpus for top-followed + upcoming-show performers; rebuilds song index. |
| `discover/ingest` | 05:00 | Daily | Ticketmaster ingest (phases 1–4), then the calendar page of each venue an admin set one for, at the frequency chosen there (plain page fetch plus one Groq call per 10,000 characters of page text, charged to the system allowance). Feeds the Discover tab and the digest's "new announcements". (Was weekly; now daily.) |
| `backfill/performer-images` | 05:30 | Daily | Backfills performer photos. |
| `backfill/venue-photos` | 05:45 | Daily | Refreshes venue photos (Google Places, photo-only field mask → free IDs-Only SKU). Also re-fetches Google coordinates older than 25 days (Google allows 30) and looks up place IDs for venues not asked about in the last 30 days; those two passes are paid calls, capped at 60 and 40 per run and charged to the system allowance. |
| `backfill/performer-ids` | 06:00 | Daily | Combined performer external-ID sweep, in order: Ticketmaster → Spotify → Wikidata catalog IDs. |
| `backfill/show-cover-images` | 06:15 | Daily | Backfills show cover images. |
| `backfill/show-ticket-urls` | 06:45 | Daily | Fills `ticket_url` for future shows imported without a TM link. |
| `health/morning-check` | 07:00 | Daily | Runs all health checks and emails the operator (one hour before the digest). |
| `notifications/daily-digest` | 08:00 | Daily | Builds and sends each user's daily email digest. |
| `spotify/recently-played` | 09:00 | Daily | Recently-played priming-stat sweep (~6h post-show). |
| `billing/check-subscriptions` | every 15 min | Sub-daily | Re-reads subscriptions around a renewal, after someone opened the payment page, and once a day, in case a webhook never came. Scheduled only where paying on the website is set up. |
| `enrichment/setlist-tour-watch` | every 3h | Sub-daily | Refreshes setlists for performers on active multi-night runs (per-performer dedup → once/day each). |
| `spotify/purge-revoked-tokens` | 02:00 | Daily | Deletes the Spotify data of users who removed Showbook on Spotify's side more than 2 days ago (Spotify's terms allow 5) or whose Spotify switch is off. |
| `spotify/year-end-soundtrack` | Dec 31 03:00 | Yearly | Builds each user's year-end Spotify soundtrack playlist. |

**Media orphaned before migration 0065.** Account and show deletes used to
leave their photos and videos in R2. To find and queue those for the nightly
sweep, run once on the prod host (dry run first, then `--apply`):

```bash
pnpm prod:tools pnpm --filter @showbook/jobs reconcile-orphan-media
```

The prod web image is Next's standalone output (no pnpm or package scripts),
so `prod:tools` runs one-off scripts like this in a full-workspace container
built locally from the Dockerfile's `dev` stage, against the prod DB.

It skips objects modified in the last 24 hours and anything not shaped like a
media key, and is safe to re-run.

The individual `prune/orphan-catalog`, `prune/past-announcements`,
`prune/orphan-media`, and `backfill/performer-{ticketmaster,spotify,wikidata}-ids`
queues stay registered but **unscheduled** — they're fanned out by the combined
`prune/nightly` / `backfill/performer-ids` sweeps above, and remain individually
triggerable from the `/admin` page. User-triggered ingests
(`discover/ingest-{venue,performer,region}`, `enrichment/setlist-corpus-fill`,
`enrichment/song-index-rebuild`) have no schedule.

## Email Notifications

The daily digest is a Resend-backed email sent at 08:00 ET to users with the
daily email switched on in Settings. The HTML template lives in
`packages/emails/src/DailyDigest.tsx` and is sent from the digest job in
`packages/jobs/src/notifications.ts`.

- `pnpm email:smoke` — render with sample fixtures, write HTML to disk for
  visual inspection. Override path with `SMOKE_OUT=...`.
- `pnpm email:preview` — react-email dev server with hot reload at
  http://localhost:3030.
- `pnpm --filter @showbook/jobs run-daily-digest` — run the real digest job
  against your dev DB. Without `RESEND_API_KEY` it logs `Would send to ...`
  for each user instead of delivering.

## Ask Claude about your shows (MCP)

Showbook exposes an [MCP](https://modelcontextprotocol.io) server at
`<NEXTAUTH_URL>/api/mcp` (Streamable HTTP, stateless). Any MCP client
that supports remote servers with OAuth can connect; Claude is the
intended one. Code lives in [`packages/mcp/`](packages/mcp/); the
design decision is in the knowledge vault
(`brain/projects/showbook/decisions/2026-12-09-mcp-server.md`).

Connect a client:

- **claude.ai / Claude Desktop:** Settings → Connectors → Add custom
  connector, URL `https://<your-host>/api/mcp`. Leave the OAuth client
  fields empty; the client registers itself.
- **Claude Code:**

  ```bash
  claude mcp add --transport http showbook https://<your-host>/api/mcp
  ```

  then run `/mcp` inside Claude Code to sign in.

The client opens `/oauth/authorize` in a browser. You sign in with the
same Google account and allowlist as the web app (`AUTH_ALLOWED_*`),
then approve. Approved clients are listed under Settings → AI
assistants on web (Me → AI assistants on mobile), where Disconnect revokes them immediately.

What a client can do: read your shows, artists, venues, stats, setlists
and the discover feeds, search Ticketmaster, add a show, and follow or
unfollow artists and venues. It cannot edit or delete shows. 18 tools
in all; the server sends usage instructions to the client on connect.

Operator notes:

- **Issuer and resource URL are `NEXTAUTH_URL`.** It must be the public
  tunnel hostname in prod, or discovery metadata will point clients at
  the loopback address.
- Endpoints: `/.well-known/oauth-authorization-server`,
  `/.well-known/oauth-protected-resource`, `/api/oauth/register`
  (RFC 7591, public clients, PKCE S256 required), `/api/oauth/token`,
  `/api/mcp`. Access tokens last 1 hour, refresh tokens 30 days with
  rotation. Tokens are stored as SHA-256 hashes in the `mcp_oauth_*`
  tables (migration 0062).
- Rate limits are in-process per-minute buckets: 60 tool calls and 10
  writes per user, 10 registrations per IP per hour, 30 token requests
  per IP per minute. Tool calls run through the same tRPC procedures as
  the apps, so they are charged to the calling user's daily cost cap
  like any other request.
- No new env vars.

## Mobile app

The Expo app at [`apps/mobile/`](apps/mobile/) mirrors the web app's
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
pnpm mobile:e2e:ios     # Maestro flows on a local iOS simulator
pnpm mobile:e2e:dry     # Dry-run Maestro flows (no device)
pnpm mobile:trust-localhost-cert  # one-time iOS sim cert trust for https://localhost:3001
```

Set `EXPO_PUBLIC_API_URL` to `https://localhost:3001` for an iOS
simulator pointed at the local web stack with the dev cert, or to a
LAN/tunnel URL for a physical device. Google sign-in requires the development client or a
signed native build; Expo Go uses an `exp://...` redirect URI that
Google rejects. Build / submit / push-notification follow-ups live in
[`docs/specs/mobile-deployment.md`](docs/specs/mobile-deployment.md)
and the knowledge vault (`brain/projects/showbook/plans/planned-improvements.md`).

## Security

Found a vulnerability? Please report it privately — see [`docs/SECURITY.md`](./docs/SECURITY.md).

For the operational guardrails (rate limits, per-user LLM caps, auth allowlist, test-route gating), see [`docs/GUARDRAILS.md`](./docs/GUARDRAILS.md).

## Legal

Public legal pages ship with the web app under `apps/web/app/(public)/` — these are the URLs the app stores ask for at submission:

- `/privacy` — privacy policy (what's collected, retention, deletion)
- `/terms` — terms of service
- `/account-deletion` — data-deletion instructions (**required** by Google Play)
- `/support` — contact address and answers to common questions (the App Store support URL)

Contact address and governing law are env-driven (`LEGAL_CONTACT_EMAIL`, `LEGAL_GOVERNING_LAW`); set them in `.env.prod` (read per request; restart the web container after a change) or the pages fall back to generic wording with no address.

## License

[MIT](./LICENSE) © 2026 Ethan Smith.
