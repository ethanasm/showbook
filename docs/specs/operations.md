# Showbook — Operations

Operator runbook for the self-hosted prod stack: deploy, query the
database from another machine, and test isolation details. The
[self-hosting guide](../self-hosting.md) covers what gets you to a running prod web
container; everything beyond that lives here.

## Stack layout (dev vs prod)

Both compose files bind to `127.0.0.1` only — Cloudflare Tunnel
(cloudflared) runs on the same host and reaches web via loopback. Dev
and prod coexist on different host ports so both stacks can run
simultaneously.

| Stack | Compose file | Project | Web port | DB port | DB name / role |
|-------|--------------|---------|----------|---------|----------------|
| dev   | `infra/docker-compose.yml`      | `showbook-dev`  | `127.0.0.1:3001` | `127.0.0.1:5433` | `showbook` / `showbook` |
| prod  | `infra/docker-compose.prod.yml` | `showbook-prod` | `127.0.0.1:3002` | `127.0.0.1:5434` | `showbook_prod` / `showbook_prod` |
| e2e   | `infra/docker-compose.e2e.yml`  | `showbook-e2e`  | `127.0.0.1:3004` | `127.0.0.1:5435` | `showbook_e2e` / `showbook_e2e` |

Playwright's E2E dev server defaults to `3003` (override with
`PLAYWRIGHT_PORT`) so it doesn't fight with either stack. The
Cloudflare Tunnel ingress for the prod hostname must point at
`http://localhost:3002` — see
[`cloudflare-tunnel-setup.md`](cloudflare-tunnel-setup.md).

Postgres volumes are namespaced (`showbook_pgdata` vs
`showbook-prod_pgdata`), so dev and prod don't share data,
credentials, or a host port. The
[`scripts/guard-not-prod-db.mjs`](../../scripts/guard-not-prod-db.mjs)
script refuses any dev/test workspace command whose `DATABASE_URL`
points at a `showbook_prod*` database.

## Mobile e2e backend (showbook-e2e)

The Maestro Android suite
([`.github/workflows/mobile-e2e.yml`](../../.github/workflows/mobile-e2e.yml))
needs a backend the emulator can call with a bearer token the workflow
mints at build time. That backend is the `showbook-e2e` stack
([`infra/docker-compose.e2e.yml`](../../infra/docker-compose.e2e.yml)):
the same sealed web image prod runs, against its own postgres, its own
`AUTH_SECRET`, and an allowlist pinned to the synthetic
`maestro-e2e@showbook.test` user. It is **not** the Playwright
`showbook_e2e` database inside the dev postgres container — that one
is wiped on every `pnpm test:e2e` run; this one is long-lived so the
fixture shows the flows create persist between runs.

**Lockdown posture.** Both ports bind to `127.0.0.1` only and there is
no Cloudflare Tunnel ingress for this stack — do not add one. The only
intended client is the Android emulator on the same host, which
reaches web via `http://10.0.2.2:3004` (the emulator NAT's alias for
the host loopback). The e2e `AUTH_SECRET` is distinct from prod's, so
an e2e token is worthless against prod data; conversely a prod token
can't authenticate here. No external API keys are configured
(enrichment boundaries are non-blocking by design), `/api/test/*`
stays disabled, and logs stay in `docker logs showbook-e2e-web` (no
Axiom).

**How CI authenticates (no secrets to manage).** The workflow runs on
the same box as the stack, so its **"Mint e2e session from the running
backend"** step reads `showbook-e2e-web`'s own `AUTH_SECRET` and
`encode`s the bearer *inside the container* each run, upserting the
`maestro-e2e@showbook.test` user row. The backend URL is hardcoded to
`http://10.0.2.2:3004` in the workflow, and a post-build step asserts
that URL was inlined into the APK. So there is nothing to keep in
sync — the old `MAESTRO_E2E_TOKEN` / `MAESTRO_E2E_USER_JSON` /
`EXPO_PUBLIC_API_URL` repo secrets are unused and can be deleted. (E2E
APK builds carry a build-time cleartext exception for the `http://`
host — see the `IS_E2E_BUILD` plugin in `apps/mobile/app.config.ts`;
store builds keep the strict HTTPS-only policy.)

**First-time setup** (on the prod box, in `/opt/showbook`) — just
stand the stack up; CI handles credentials:

```bash
# Secrets file (gitignored). Two values, both e2e-specific — must NOT
# match prod's:
cat > .env.e2e <<EOF
POSTGRES_PASSWORD=$(openssl rand -hex 24)
AUTH_SECRET=$(openssl rand -base64 48)
EOF
chmod 600 .env.e2e

# Start + migrate. e2e:up rides the local
# ghcr.io/ethanasm/showbook-web:latest image the last prod deploy
# pulled (no GHCR login needed); deploy.yml refreshes it thereafter.
pnpm e2e:up
pnpm e2e:db:migrate
```

That's it — the next Maestro run mints its own session against this
stack. (`pnpm mint:e2e-token` / `scripts/mint-e2e-token.mjs` still
exists for ad-hoc local minting + curl smoke tests against
`localhost:5435`, but CI no longer needs it.)

**Staying current.** `deploy.yml` re-runs `pnpm e2e:up` +
`pnpm e2e:db:migrate` after every prod deploy (guarded on `.env.e2e`
existing, non-fatal), so the e2e backend's API and schema track
`main` without operator action. If prod deploys run on another host,
`mobile-e2e.yml` does this instead. Manual refresh: same two commands.

**Triaging `UNAUTHORIZED` in Maestro runs** ("Couldn't load shows" /
"Could not save show" with the sign-in step passing — the bypass
loads the minted session without re-validating it). Because CI mints
the token in-container, a secret mismatch is no longer possible, so
the cause is on the backend:

1. **Stack down / unreachable** — the mint step fails fast
   (`showbook-e2e-web container is not running`); bring it up with
   `pnpm e2e:up`. A reachability problem in the *app* surfaces as
   network errors, not `UNAUTHORIZED`; check `pnpm e2e:logs` and
   `curl -s http://localhost:3004/api/health/live`.
2. **Allowlist** — logs `auth.mobile_session_denied` in
   `docker logs showbook-e2e-web`. The compose defaults
   `AUTH_ALLOWED_EMAILS` to `maestro-e2e@showbook.test`; if you
   overrode it in `.env.e2e`, keep that address on it.

## Continuous deployment

[`.github/workflows/deploy.yml`](../../.github/workflows/deploy.yml)
redeploys the prod box every time CI passes on `main`. It runs on a
**self-hosted GitHub Actions runner** installed on the prod machine,
fetches the deploy SHA into a fixed prod tree, pulls the new image,
migrates with it, and then swaps the running container (`pnpm prod:pull`,
`pnpm prod:db:migrate:pre`, `pnpm prod:up`). No inbound ports are required — the runner
connects out to GitHub, so this works behind Cloudflare Tunnel.

One-time setup on the prod host:

```bash
pnpm setup:runner
```

This clones the repo to `/opt/showbook` (override with `$PROD_DIR`),
downloads the GitHub Actions runner, registers it with the
`showbook-prod` label, writes a `.env` so the service can find docker /
pnpm / git, and installs it as a launchd (macOS) or systemd (Linux)
service. The script is idempotent — rerun it safely after upgrades.

After the script finishes, edit `/opt/showbook/.env.prod` with real
secrets (see [Environment variables](../self-hosting.md#environment-variables)), then
lock down fork PRs: under *Settings → Actions → General* set *Fork pull
request workflows from outside collaborators* to *Require approval for
all outside collaborators*.

After that, every push to `main` that turns CI green will redeploy. To
deploy a specific SHA on demand, use *Actions → Web Deploy (prod) → Run
workflow* and pass the SHA.

#### Deploying to a different host

Everything below is off until its variable is set.

- **Runner.** On the new host run `RUNNER_LABELS=showbook-deploy pnpm
  setup:runner`, then set the `DEPLOY_RUNNER_LABELS` repo variable to
  `["self-hosted","showbook-deploy"]`. Deploys go there from the next run.
  Never give that host the `showbook-prod` label: `mobile-e2e.yml` runs
  pull request code on any runner that has it. The label only routes jobs.
  A pull request can name any label, so keep fork approval on (see above).
- **Only one live copy.** Stop the old host's web container before the new
  one starts. The scheduled jobs run inside it, so two copies would send
  emails and use API quotas twice. Move the data first.
- **`PROD_DIR`.** The repo variable applies to both hosts: `deploy.yml`
  reads it on the new one, `mobile-e2e.yml` on the old one. Use the same
  path on both.
- **Mobile e2e backend.** It stays on the old host. With
  `DEPLOY_RUNNER_LABELS` set, `mobile-e2e.yml` refreshes it before each
  run, because `deploy.yml` no longer can.
- **Memory.** On a small host set `WEB_NODE_HEAP_MB`, `WEB_MEM_LIMIT` and
  `DB_MEM_LIMIT` in `.env.prod`. For 4 GB of RAM use `1536`, `2g` and `1g`.
- **Database settings.** The `command` of the `db` service in
  `infra/docker-compose.prod.yml` preloads `pg_stat_statements`, which the
  query-time metrics need. Changing that line makes the next deploy recreate
  the container, so the site is without its database for a few seconds.
- **Old backups.** `prune-backups.yml` follows the deploys, so nothing prunes
  the old host any more, and `/privacy` promises backups are gone within 30
  days. On the day of the move, set up the nightly backup on the new host and
  a daily cron on the old one that deletes dumps older than 29 days from
  `$PROD_DIR/backups` and the nightly folder. Within 30 days of the move,
  delete the stopped database volume there.
- **Disk.** Set the `PRE_MIGRATE_BACKUPS_KEEP` repo variable (for example
  `10`) and each healthy deploy deletes older `pre-migrate-*.dump` files.
  Web images need no variable: each healthy deploy keeps the 3 newest commit
  tags (two can point to the same image) and `:rollback`. Set
  `WEB_IMAGES_KEEP` to keep a different number. Unused images built over 30
  days ago go either way.

### Deploy safety net (backup → migrate → health gate → rollback)

The deploy is bracketed by guardrails so a bad image or migration can't
silently take the site down (the Cloudflare Tunnel just points at a dead
`:3002`):

1. **Capture rollback image** — before `prod:pull` pulls the new image
   (pinned to `:<deploy sha>`, which CI pushes alongside `:latest`, so the
   image always matches the checked-out tree's scripts),
   the currently-running web image id is re-tagged locally as
   `ghcr.io/ethanasm/showbook-web:rollback`.
2. **Pre-migration backup** (`pnpm prod:db:backup`) — a `pg_dump --format=custom`
   taken *inside* the db container to
   `$PROD_DIR/backups/pre-migrate-<sha>.dump`, before migrations run. This
   is a deploy-local recovery point, distinct from the nightly host-cron
   backup (`scripts/backup-postgres.mjs`, see
   [`operations/backups.md`](operations/backups.md)). A failed backup is
   fatal and blocks the migration.
3. **Migrate, then swap.** `pnpm prod:db:migrate:pre` runs the new
   image's migrator in a one-off container while the previous web
   container keeps serving; only then does `pnpm prod:up` start the new
   one. The new image reads columns its own migrations add, so the other
   order fails every request until the migration lands. This order leaves
   the previous image running against the new schema for a few seconds,
   which is safe only for additive migrations (new tables, new columns
   with defaults). A migration that drops or renames something the
   previous image reads must be split across two deploys. A failed
   migration leaves prod on the previous image. Then the **health gate**
   (`pnpm prod:health:ready`) — `curl` of `/api/health/ready` (which returns
   503 until Postgres is reachable *and* pg-boss is `started`), retried
   across the boot window.
4. **Auto-rollback on failure** — if the gate fails, the deploy re-points
   the web container at the `:rollback` image (no pull — the tag is local),
   re-checks health, and fails the workflow. **Forward DB migrations stay
   applied**; a DB restore is deliberately *not* automated (it would lose
   any writes between the snapshot and the failure).

If the migration itself was the culprit, restore the pre-migration
snapshot manually on the prod host (the deploy job summary prints these
exact commands):

```bash
docker compose --env-file .env.prod -f infra/docker-compose.prod.yml \
  cp "backups/pre-migrate-<sha>.dump" db:/tmp/restore.dump
docker compose --env-file .env.prod -f infra/docker-compose.prod.yml exec -T db \
  pg_restore --clean --if-exists --no-owner --no-acl -U showbook_prod -d showbook_prod /tmp/restore.dump
```

**Images from before 2026-12-12 (PR #852) can't run `pnpm prod:db:migrate`.**
That script now runs `node migrate/migrate.mjs`, which only exists in the
slim standalone image. If you roll the web container back to an older
image with `WEB_IMAGE_TAG=<old sha>` and need to migrate, use the old
command against it instead:
`docker compose --env-file .env.prod -f infra/docker-compose.prod.yml exec web pnpm --filter @showbook/db drizzle-kit migrate`.

### Boot-time environment validation

On boot, `apps/web/instrumentation.ts` validates the prod-critical env
(`AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `DATABASE_URL`,
`NEXTAUTH_URL`, `TOKEN_KEY` — logic in `apps/web/lib/validate-env.ts`). In
production a missing/malformed var logs `env.validate.failed` and exits
non-zero **before** serving traffic, so a typo'd `.env.prod` surfaces as a
loud crash-loop instead of confusing lazy runtime failures. (`POSTGRES_PASSWORD`
isn't checked here — `docker-compose.prod.yml` already enforces it via
`${POSTGRES_PASSWORD:?...}`.) Outside production the check only warns.

## Scheduled jobs (cron)

All background work runs as pg-boss cron jobs inside the Next.js process,
registered in [`packages/jobs/src/registry.ts`](../../packages/jobs/src/registry.ts).
**All times are America/New_York (ET)** — the `SCHEDULE_TZ` the scheduler uses.
The morning health check at 07:00 ET reports the main ones if they didn't fire (see
`SCHEDULED_EXPECTATIONS` in `packages/jobs/src/health-check/checks.ts`).

| Job (queue) | Time (ET) | Cadence | What it does |
|-------------|-----------|---------|--------------|
| `prune/nightly` | 02:00 | Daily | Combined prune sweep, in order: announcements whose last night is over at the venue, and week-old performances nobody saved → orphaned catalog rows (venues/performers/announcements) → orphaned `media_assets`, then drains `media_blob_deletions` (R2 keys queued by a trigger whenever a `media_assets` row is deleted, including account and show deletes), then AI request records older than 21 days at Langfuse, then the daily limits kept for deleted accounts (`docs/GUARDRAILS.md`), then presale codes from forwarded mail whose sale is over, then the text of `prediction_snapshots` rows over 30 days old (the rows stay). |
| `enrichment/album-metadata-fill` | 02:30 | Daily | Fills Spotify album/track metadata per performer (stalest-first), budget-bounded. |
| `shows/nightly` | 04:30, 07:30, 12:30 | 3× a day | Ticketed shows become past, and watched ones are deleted, once the night is over at the venue: 4 AM there the next morning, or the known end if later. Each run covers more of the map; a venue whose zone isn't known waits for the last one, when the day has ended everywhere. Also gives venues their time zone from their coordinates (no outside call) and queues setlist lookups. |
| `eval/run-daily-backtest` | 03:15 | Daily | Prediction-eval back-test against stored `tour_setlists` (shadow mode). |
| `enrichment/setlist-style-refresh` | 03:30 | Daily | Reclassifies each performer's setlist style from their corpus. |
| `enrichment/setlist-retry` | 04:00, 13:00 | 2× a day | Retries failed/incomplete setlist enrichments. |
| `backfill/performer-mbids` | 04:30 | Daily | Resolves missing MusicBrainz IDs (before corpus-fill, which consumes them). |
| `enrichment/setlist-corpus-fill-refresh` | 04:45 | Daily | Refreshes setlist corpus for top-followed + upcoming-show performers; rebuilds song index. |
| `discover/ingest` | 05:00 | Daily | Ticketmaster ingest (phases 1–4), which also stores [when tickets go on sale](data-sources.md#ticket-sale-times), then the calendar page of each venue an admin set one for, at the frequency chosen there (plain page fetch plus one Groq call per 10,000 characters of page text, charged to the system allowance). Feeds the Discover tab and the digest's "new announcements". (Was weekly; now daily.) |
| `backfill/performer-images` | 05:30 | Daily | Backfills performer photos. |
| `backfill/venue-photos` | 05:45 | Daily | Refreshes venue photos (Google Places, photo-only field mask → free IDs-Only SKU). Also re-fetches Google coordinates older than 25 days (Google allows 30) and looks up place IDs for venues not asked about in the last 30 days; those two passes are paid calls, capped at 60 and 40 per run and charged to the system allowance. First it reads the street and entry rules of up to 50 venues with a saved show in the next 7 days from Ticketmaster (`venue-guides.ts`). |
| `backfill/performer-ids` | 06:00 | Daily | Combined performer external-ID sweep, in order: Ticketmaster → Spotify → Wikidata catalog IDs. |
| `backfill/show-cover-images` | 06:15 | Daily | Backfills show cover images. |
| `venues/read-listings` | 06:35 | Daily | Reads the websites in `packages/scrapers/src/listings/sources.ts` and stores their shows, performances and ticket openings in `listed_productions` / `listed_performances` ([how](data-sources.md#venue-listings)). With `VENUE_SHOWS=on` it then puts them in Discover; without it, it takes them out again. The pilot sites are read only where `VENUE_PILOT` names them. About 7 page requests per venue, each after a look at robots.txt; no Ticketmaster, AI or paid call. Scheduled only on the live site; `VENUE_LISTINGS=off` stops it. |
| `backfill/show-ticket-urls` | 06:45 | Daily | Fills `ticket_url` for future shows imported without a TM link. |
| `health/morning-check` | 07:00 | Daily | Runs all health checks and emails the operator (one hour before the digest). |
| `notices/find` | 07:20 | Daily | Finds new nights, longer runs and new shows for the artists and venues people follow, and queues their notifications ([how](push-notifications.md#news-about-what-somebody-follows)). Reads only our own tables. Without `SHOW_ALERTS=on` it only notes the support acts on each bill. |
| `notifications/daily-digest` | 08:00, or hourly | Daily | Builds and sends each user's daily email digest. With `SHOW_ALERTS=on` it runs every hour and sends to those for whom it is 8 AM, by the clock where they last were (ET until that is known). |
| `spotify/recently-played` | 09:00 | Daily | Recently-played priming-stat sweep (~6h post-show). |
| `push/deliver` | every minute | Sub-daily | Sends the notifications that are due ([how](push-notifications.md)). Scheduled only where Apple's push key is set. |
| `billing/check-subscriptions` | every 15 min | Sub-daily | Re-reads subscriptions around a renewal, after someone opened the payment page, and once a day, in case a webhook never came. Scheduled only where paying on the website is set up. |
| `billing/renewal-reminders` | every 3h | Sub-daily | Reminds yearly subscribers in the UK by email 10 days before the trial ends and 35 days before each renewal. Scheduled only where paying on the website is set up. |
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
(`discover/ingest-{venue,performer,region}`, `discover/scrape-venue`,
`enrichment/setlist-corpus-fill`, `enrichment/song-index-rebuild`) have no
schedule. Neither does `billing/close-account`, queued when a deleted account's
payments couldn't be stopped right away.

Every run logs `job.start` and `job.complete` (or `job.failed`) to Axiom with
the job's name, and most also log a summary event, such as
`shows.nightly.summary` or `eval.run.complete`. The event catalog is in
[`CLAUDE.md`](../../CLAUDE.md) under "Observability and logging".

| On-demand job | When it fires | Source |
|---------------|---------------|--------|
| `enrichment/setlist-corpus-fill` | Someone opens a predicted setlist for an artist with no stored setlists yet (`setlistIntel.predictedSetlist`) or a festival's setlists; also queued by the tour watch and from `/admin` | `packages/jobs/src/setlist-corpus-fill.ts` |
| `enrichment/song-index-rebuild` | After a corpus fill brings in new setlists | `packages/jobs/src/song-index-rebuild.ts` |
| `discover/ingest-{venue,performer,region}` | Following a venue or artist, or adding a region | `packages/jobs/src/discover-ingest.ts` |
| `discover/scrape-venue` | An admin saves a venue's calendar page | `packages/jobs/src/registry.ts` |

### Quick health checks

The simplest "did everything run last night" query:

```bash
pnpm prod:query "SELECT name, state, MAX(completed_on) AS last_completed FROM pgboss.job WHERE created_on > now() - interval '24 hours' GROUP BY name, state ORDER BY name, state"
```

In Axiom, the equivalent log-side check (last 24h, sorted by most recent):

```
['apps-prod'] | where app == "showbook" and _time > ago(24h) and event in ('eval.run.complete', 'setlist.style.refresh.summary', 'health.check.summary', 'notifications.digest.summary') | project _time, event, msg | order by _time desc
```

Missing rows / events in either query means a job was skipped or
the registry failed to register the schedule — start with
`docker logs showbook-prod-web 2>&1 | grep pgboss.boot` to see if
the boot completed cleanly.

## Querying the prod database from another machine

Postgres is bound to `127.0.0.1:5434` on the prod host, so direct
connections require either an SSH tunnel (DBeaver / `psql`) or the
read-only HTTPS endpoint described here.

`POST /api/admin/sql` accepts a single `SELECT` / `EXPLAIN` / `WITH` /
`SHOW` / `TABLE` / `VALUES` statement, runs it inside a `BEGIN READ
ONLY` transaction with a 3s `statement_timeout`, and returns up to 1000
rows as JSON. Bearer-auth'd via `ADMIN_QUERY_TOKEN`. Disabled (401)
when the token is unset or shorter than 32 chars. Rate-limited per
client IP at 30 requests / 60s.

The body is `{ "query": "..." }`, optionally with `params` binding
`$1`-style placeholders:

```json
{ "query": "select * from shows where id = $1", "params": ["abc"] }
```

`params` accepts up to 32 values, each a JSON scalar (string / number /
boolean / null) or a one-level array of strings / numbers / nulls —
arrays are what `where name = any($1)` binds. Objects, nested arrays,
and **booleans inside arrays** are refused with 422; the last because
postgres-js declares such an array with the element type and then
applies the scalar serializer, so `select $1::bool` with `[[true]]`
silently returns `false`. The whole body is capped at 1 MiB, drained
rather than buffered.

It exists so programmatic clients don't have to inline their own
literals to use the endpoint — see "Pointing mcp-queue-doctor at prod"
below.

```bash
# One-time: generate the token and add to .env.prod, then restart prod web.
openssl rand -hex 32     # → ADMIN_QUERY_TOKEN=<value>
pnpm prod:up             # restart picks up the new env

# From a dev machine (or Claude Code on the web):
export ADMIN_QUERY_URL=https://<your-tunnel-hostname>
export ADMIN_QUERY_TOKEN=<value-from-.env.prod>
pnpm prod:query "select count(*) from shows"
pnpm prod:query --file query.sql
echo "select * from users limit 5" | pnpm prod:query
```

Writes are blocked at the Postgres engine — the `READ ONLY` transaction
errors any INSERT/UPDATE/DELETE/DDL with SQLSTATE `25006`.

### Pointing mcp-queue-doctor at prod

[`mcp-queue-doctor`](https://github.com/ethanasm/mcp-queue-doctor) is an
MCP server that diagnoses the pg-boss queue — retry storms, stuck jobs,
missed schedules, duplicate registrations. Its heuristics were extracted
from `packages/jobs/src/health-check/checks.ts`, so it answers the same
questions the morning health-check email does, on demand.

It normally connects straight to Postgres, which a machine outside the
prod host can't do. Instead it can run its SQL through this endpoint,
which is why `params` exists: no port to open, no database credential to
distribute, the read-only guarantee enforced by the engine here rather
than by the client, and every query it runs lands in Axiom as
`admin.sql.query`.

**It is already wired up.** The repo-root `.mcp.json` declares the
server, and `enableAllProjectMcpServers` in `.claude/settings.json` lets
it start without an interactive trust prompt (a cloud session has nobody
to answer one). The config carries no secret — it reads
`${ADMIN_QUERY_URL}` and `${ADMIN_QUERY_TOKEN}` from the session
environment, the same two variables `pnpm prod:query` uses.

So the setup is just exporting those two, exactly as for `prod:query`:

```bash
export ADMIN_QUERY_URL=https://<prod-host>
export ADMIN_QUERY_TOKEN=<value-from-.env.prod>
```

Then ask it "is anything wrong with the queue?".

Four things worth knowing:

- **The version is pinned** (`mcp-queue-doctor@0.2.2`). The HTTP transport
  landed in 0.2.0 (0.1.0 has none and would fail at startup demanding a
  `DATABASE_URL`), and `QUEUE_DOCTOR_THRESHOLDS` landed in 0.2.1. Pinning
  also means a future release can't silently change what runs against
  prod — the cost is that picking up a new one is a deliberate edit here.
- **Rule thresholds are tunable** via `QUEUE_DOCTOR_THRESHOLDS`, a JSON
  object merged over the defaults. Worth knowing because the defaults
  were tuned to *this* queue, so they will read as noise on any other:
  the eleven `dead-queue` notes prod currently reports are all queues
  deliberately registered-but-unscheduled for `/admin` triggers, and
  `{"idleQueueSeconds":7776000}` silences them. An unknown key fails
  startup rather than being ignored.
- **The endpoint's limits win, not the tool's.** The 3s
  `statement_timeout` and 1000-row cap here override
  `QUEUE_DOCTOR_STATEMENT_TIMEOUT_MS` / `QUEUE_DOCTOR_MAX_ROWS`.
- **One `diagnose` is roughly a dozen requests** against the 30/60s rate
  limit, so a few in a row start returning 429. The tool surfaces the
  `retry-after` rather than failing opaquely.
- **`ADMIN_QUERY_URL` is not namespaced per project.** Other repos in a
  shared workspace use the same variable name, so a session that has one
  of theirs exported will point the queue doctor at the wrong host — it
  shows up as a 404 from a URL you didn't expect. Check the value before
  believing a strange result.

### Restricting the endpoint to a dedicated read-only role (recommended)

By default, `/api/admin/sql` connects via `DATABASE_URL` — i.e. as the app's
main role, which owns the schema. The `BEGIN READ ONLY` transaction blocks
writes, but a privileged role can still SELECT `pg_read_file`, `pg_authid`, and
the NextAuth `accounts` / `sessions` / `verification_tokens` tables (which
hold OAuth refresh tokens and session material). If `ADMIN_QUERY_TOKEN`
leaks, that's an account-takeover-class incident.

Migration `0027_admin_query_role.sql` adds a dedicated `showbook_query` role
with SELECT on public tables only, with explicit REVOKE on the three auth
tables above. Migration `0096` does the same for `calendar_feeds`, whose tokens
open a private calendar. Wire the endpoint up to it as a one-time post-migration step:

```bash
# On the prod host, after `pnpm prod:db:migrate` has run 0027 (the role exists
# as NOLOGIN until you do this). Use a long random password — it never needs
# to be typed by a human, only loaded from .env.prod.
PASSWORD=$(openssl rand -hex 32)
docker compose -f infra/docker-compose.prod.yml -p showbook-prod exec -T db \
  psql -U showbook_prod -d showbook_prod \
    -c "ALTER ROLE showbook_query WITH LOGIN PASSWORD '$PASSWORD'"

# Then add to .env.prod and restart:
echo "ADMIN_QUERY_DATABASE_URL=postgresql://showbook_query:$PASSWORD@db:5432/showbook_prod" >> .env.prod
pnpm prod:up
```

**On a server restored from a dump the role is missing**, because a dump has no
roles. Migrations that already ran don't run again, so make it by hand before the
step above, and take back every table a later migration took from it:

```bash
PSQL="docker compose -f infra/docker-compose.prod.yml -p showbook-prod exec -T db \
  psql -v ON_ERROR_STOP=1 --single-transaction -U showbook_prod -d showbook_prod"
{ cat packages/db/drizzle/0027_admin_query_role.sql
  echo 'REVOKE ALL ON calendar_feeds FROM showbook_query;'; } | $PSQL
```

The endpoint prefers `ADMIN_QUERY_DATABASE_URL` when set and falls back to
`DATABASE_URL` otherwise, so this is a safe roll-forward — adopt it when
ready without breaking existing flows. Verify the lockdown is live:

```bash
pnpm prod:query "select 1 from accounts limit 1"
# expect: 500 server_error with details "permission denied for table accounts"
pnpm prod:query "select count(*) from users"
# expect: 200 with a row count
```

## E2E database isolation

Development data lives in the `showbook` database. Playwright tests use a
separate `showbook_e2e` database in the same Postgres container so
`/api/test/seed` can wipe and rebuild fixtures without touching local dev
data.

`pnpm test:e2e` runs `pnpm dev:db:prepare:e2e` first, then starts a
Playwright-owned Next.js dev server at `https://localhost:3003` (override
with `PLAYWRIGHT_PORT`) with:

```bash
DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e
ENABLE_TEST_ROUTES=1
NEXTAUTH_URL=https://localhost:3003
```

The `/api/test/*` routes are disabled unless `ENABLE_TEST_ROUTES=1` is set
and the active database name is `showbook_e2e`. Integration tests
(`pnpm test:integration`) share the same `showbook_e2e` database and use
the same guard.
