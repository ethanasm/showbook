# Showbook guardrails

This is the canonical list of safety/cost limits enforced by the application
itself — the things that protect a Showbook deployment from accidental or
hostile cost-runaway, abuse, or data exposure. Repository-level controls
(branch protection, secret scanning, Dependabot) are configured in the
GitHub Settings UI and live outside this file.

Every limit listed here is per-user unless noted otherwise. Limiter state
lives in two tiers:

- **Per-minute buckets** stay in a `Map` in `packages/api/src/rate-limit.ts`
  — in-process, reset on restart, fine for a single self-host deployment
  whose windows clear in a minute anyway. (If you scale horizontally, swap
  this helper for a shared-backend implementation — the durable tier below
  already shows the shape.)
- **The money tier** — the per-user daily LLM quota, the hourly bulk-scan
  quota, the deployment-wide daily LLM **spend** ceiling, and the global
  iTunes lookup guard — is backed by
  [`mcp-budget-governor`](https://www.npmjs.com/package/mcp-budget-governor)
  ([source](https://github.com/ethanasm/mcp-budget-governor)) over
  **Postgres** (`packages/api/src/budget.ts`; counters in `mcpbg_counters`,
  schema auto-created at first use the way pg-boss owns its schema). These
  survive restarts: a redeploy no longer hands every user a fresh 50-call
  LLM day. Without `DATABASE_URL` (unit tests, offline dev) the same layer
  runs on an in-process backend.

  The library was extracted from vacation-price-tracker's rate limiter and
  ships as two packages — npm and PyPI — over one shared contract, so the
  counters here use the same key scheme and the same atomic operations that
  project's Python API uses. Its Postgres backend exists because of this
  adoption: showbook has no Redis, and the key scheme made a Postgres
  implementation viable (every key carries a UTC bucket, so a new window is a
  new row and expiry is garbage collection rather than correctness).

The daily **spend** ceiling is the one limit denominated in dollars:
every Groq call is priced (tokens × Groq's per-Mtok rates) and metered
against `SHOWBOOK_LLM_DAILY_BUDGET_USD` (default $5/day, all users
combined). When the day's spend crosses it, further LLM calls — user-facing
and pg-boss jobs alike — are shed until midnight UTC. Per-user call caps
bound one user's share; this bounds the operator's bill.

---

## Auth and session gates

| Gate | Where | Behaviour |
|------|-------|-----------|
| Sign-in allowlist | `apps/web/lib/auth-allowlist.ts`, wired in `apps/web/auth.config.ts` | If `AUTH_ALLOWED_EMAILS` and `AUTH_ALLOWED_DOMAINS` are both unset → open sign-up. If either is set → sign-in callback denies anyone not on the list. |
| tRPC `protectedProcedure` | `packages/api/src/trpc.ts` | Every mutation/query in the app routers requires a valid session. |
| tRPC `adminProcedure` | `packages/api/src/trpc.ts`, `packages/api/src/admin.ts` | Operator-only mutations. Requires `ctx.session.user.id` to resolve to a `users.email` listed in `ADMIN_EMAILS` (comma-separated). Closed by default — empty/unset → no admins. Email check is case-insensitive and re-derived from the DB on every call. |
| `/api/test/*` triple gate | `apps/web/app/api/test/_guard.ts` | Refuses to run unless **all three** are true: `NODE_ENV !== 'production'`, `ENABLE_TEST_ROUTES === '1'`, and the active DB name matches `TEST_DATABASE_NAME` (default `showbook_e2e`). |
| iCal feed authorization | `apps/web/app/api/shows/[id]/ical/route.ts`, `apps/web/app/api/announcements/[id]/ical/route.ts` | Show feeds require the requesting user to own the show. Announcement feeds require an active follow on the linked venue or performer. |
| Venue-photo proxy | `apps/web/app/api/venue-photo/[venueId]/route.ts` | Requires a session. Without it Google Places photo enumeration would burn the operator's API quota anonymously. |
| Gmail scan REST | `apps/web/app/api/gmail/scan/route.ts` | Requires a session. |
| Inbound email | `apps/web/lib/inbound-email.ts` (route `/api/inbound-email`), `packages/api/src/inbound-email/signature.ts` | No session: called by the Cloudflare Email Worker. 404 unless `INBOUND_EMAIL_DOMAIN` and `INBOUND_EMAIL_SECRET` are set. Every request must carry an HMAC-SHA256 over timestamp, envelope recipient and body hash, within five minutes; anything else is a 401. The headers are checked before any of the body is read (present, timestamp in the window, signature shaped like one), and reading stops at the size cap. The user is resolved from the unguessable token in the recipient address; an unknown or rotated address gets the same 200 as a real one, so addresses cannot be probed. |
| MCP bearer tokens | `packages/mcp/src/http.ts`, `packages/mcp/src/oauth/store.ts` | `/api/mcp` requires an OAuth access token minted through the `/oauth/authorize` consent page (Google session + the same allowlist). Every request re-checks token expiry, grant revocation and the allowlist. Tool calls run as that user through `appRouter.createCaller`, so `protectedProcedure` and every per-procedure limit below still apply. A reused authorization code or refresh token revokes the whole grant. |

---

## Per-user rate limits

Implemented via `enforceRateLimit(key, { max, windowMs })` from
`packages/api/src/rate-limit.ts`. Hitting the limit raises a tRPC
`TOO_MANY_REQUESTS` (HTTP 429).

### Per-minute (cheap searches)

| Procedure / route | Limit | Source |
|-------------------|-------|--------|
| `venues.search` | 60 / min | `packages/api/src/routers/venues.ts` |
| `performers.search` | 60 / min | `packages/api/src/routers/performers.ts` |
| `performers.searchExternal` | 30 / min | `packages/api/src/routers/performers.ts` |
| `enrichment.searchTM` | 60 / min | `packages/api/src/routers/enrichment.ts` |
| `enrichment.fetchTMEventByUrl` | 60 / min | same |
| `enrichment.fetchSetlist` | 30 / min | same |
| `enrichment.searchPlaces` | 30 / min | same |
| `enrichment.placeDetails` | 30 / min | same |
| MCP tool calls (any) | 60 / min per user | `packages/mcp/src/server.ts` (`RATE_LIMITS`). Returned to the model as a tool error, not a 429. |
| MCP write tools (`add_show`, follow/unfollow) | 10 / min per user | same |
| `/api/oauth/register` | 10 / hour per IP | `packages/mcp/src/http.ts` (`PUBLIC_LIMITS`), HTTP 429 |
| `/api/oauth/token` | 30 / min per IP | same |

### Per-hour (bulk Gmail scans)

| Procedure / route | Limit | Env override |
|-------------------|-------|--------------|
| `/api/gmail/scan` (REST) | 5 / hr | hard-coded |
| `enrichment.bulkScanGmail` (tRPC) | 5 / hr | `SHOWBOOK_BULK_SCAN_PER_HOUR` |
| `enrichment.gmailCollectMessages` | 5 / hr | same env, shared bucket (`bulk-scan:<userId>`) |

### Per-day (forwarded emails)

| Limit | Default | Env override | Source |
|-------|---------|--------------|--------|
| Forwarded messages processed per user per UTC day (every recorded message counts, ticket or not; messages still being processed count too, so a burst sent at once cannot pass the cap) | 25 | `SHOWBOOK_INBOUND_EMAILS_PER_DAY` | `packages/api/src/inbound-email/process.ts` |
| Forwarding-address rotations | 10 / hr | hard-coded | `packages/api/src/routers/email-forwarding.ts` |

Over the cap, the message is bounced with a reason. Duplicates (same
Message-ID) and mail that fails the ticket heuristic never reach Groq.

### Per-day (LLM calls)

A single per-user budget shared across every user-initiated Groq call. Each
of the procedures below increments the same `llm:<userId>` bucket before
invoking the model.

| Procedure | Source |
|-----------|--------|
| `enrichment.parseChat` (chat-mode Add) | `packages/api/src/routers/enrichment.ts` |
| `enrichment.extractCast` (playbill vision) | same |
| `enrichment.extractFromPdf` | same |
| `enrichment.scanGmailForShow` | same |
| `enrichment.bulkScanGmail` | same |
| `enrichment.gmailProcessBatch` | same |
| Forwarded email (`processInboundEmail`) | `packages/api/src/inbound-email/charge.ts`. Charged to the user who owns the address, once per Groq call (a message whose body gives nothing and whose PDF is then read costs two). A message that arrives after the user's budget or the deployment-wide LLM budget is spent is bounced with a reason and not recorded, so it can be forwarded again the next day. A Groq outage is answered with a 503 and not recorded either, so the sending server delivers the message again. |

| Limit | Env override |
|-------|--------------|
| 50 / day | `SHOWBOOK_LLM_CALLS_PER_DAY` |

---

## Per-call size caps

These bound the cost of a single request, independent of how often the user
calls.

| Cap | Default | Env override | Source |
|-----|---------|--------------|--------|
| Gmail messages collected per `/api/gmail/scan` | 200 | hard-coded `MAX_MESSAGES_PER_SCAN` | `apps/web/app/api/gmail/scan/route.ts` |
| Gmail messages collected per `bulkScanGmail` / `gmailCollectMessages` | 200 | `SHOWBOOK_BULK_SCAN_MESSAGE_CAP` | `packages/api/src/llm-quota.ts` |
| `gmailProcessBatch` `messageIds[]` length | 50 | hard-coded zod `.max(50)` | `packages/api/src/routers/enrichment.ts` |
| Email body fed to Groq | 8 000 chars | hard-coded `.slice(0, 8000)` | `packages/api/src/groq.ts` |
| PDF text fed to Groq | 8 000 chars | hard-coded | same |
| Forwarded email size | 5 MiB | `SHOWBOOK_INBOUND_EMAIL_MAX_BYTES` (app, read as a capped stream) and `MAX_BYTES` (Worker) | `packages/api/src/inbound-email/config.ts`, `infra/email-worker/wrangler.jsonc` |
| PDF attachments per forwarded email | 3 kept, 2 MiB each, only the first is read | hard-coded | `packages/api/src/inbound-email/mime.ts` |
| Groq calls per forwarded email | 2 (body, then one PDF) | hard-coded | `packages/api/src/inbound-email/process.ts` |
| MIME nesting / parts / header size | 20 / 100 / 256 KiB | hard-coded | `packages/api/src/inbound-email/mime.ts` |

---

## Media storage quotas

All defaults are env-tunable (see `packages/api/src/media-config.ts`).
Enforced server-side at the `createUploadIntent` mutation
(`packages/api/src/routers/media.ts`).

| Quota | Default | Env override |
|-------|---------|--------------|
| Global (all users combined) | 8 GiB | `MEDIA_GLOBAL_QUOTA_BYTES` |
| Per user | 1 GiB | `MEDIA_USER_QUOTA_BYTES` |
| Per show | 300 MiB | `MEDIA_SHOW_QUOTA_BYTES` |
| Photo source upload | 20 MiB | `MEDIA_PHOTO_MAX_SOURCE_BYTES` |
| Photo stored (post-encode) | 5 MiB | `MEDIA_PHOTO_MAX_STORED_BYTES` |
| Video stored | 150 MiB | `MEDIA_VIDEO_MAX_BYTES` |
| Photos per show | 30 | `MEDIA_SHOW_MAX_PHOTOS` |
| Videos per show | 2 | `MEDIA_SHOW_MAX_VIDEOS` |
| Allowed image MIME types | `image/jpeg,png,webp,heic,heif` | `MEDIA_ALLOWED_IMAGE_TYPES` |
| Allowed video MIME types | `video/mp4` | `MEDIA_ALLOWED_VIDEO_TYPES` |
| Local upload route enabled | only when `MEDIA_STORAGE_MODE=local` | hard-coded — production R2 mode uses presigned URLs |

---

## Output validation

LLM responses are not trusted blindly. Every Groq call funnels through
`traceLLM` in `packages/api/src/groq.ts`, and the JSON output is validated
against a zod schema (`parsedShowInputSchema`,
`extractedTicketInfoSchema`, `castResponseSchema`) before being returned to
callers. A response that doesn't match the schema is either dropped (where
the caller can tolerate `null`) or surfaced as a thrown error — it never
flows into the database.

The venue-photo proxy additionally checks that upstream returns a
`content-type: image/*` header before forwarding bytes, and stamps
`X-Content-Type-Options: nosniff` on the response.

---

## Upstream-protective limits

These don't protect Showbook directly — they protect the upstream APIs from
us, which keeps the operator's quota healthy.

| Limit | Source |
|-------|--------|
| Ticketmaster: 5 req/sec across all users (200 ms `MIN_INTERVAL_MS`, single in-process token) | `packages/api/src/ticketmaster.ts` |
| Ticketmaster: automatic backoff + retry on HTTP 429 | same |
| Groq email-extraction: up to 3 retries with `Retry-After` honoured | `packages/api/src/groq.ts` (`extractShowFromEmail`) |

---

## Admin-only mutations

Mutations under `packages/api/src/routers/admin.ts` use `adminProcedure`
(see "Auth and session gates" above) and additionally enforce a per-admin
rate limit of 4 calls per hour each as defense-in-depth, since both touch
shared upstream API budgets:

| Procedure | Effect | Upstream APIs |
|-----------|--------|---------------|
| `admin.backfillVenueCoordinates` | Geocodes every venue with a known city but missing lat/lng/stateRegion. | Google Geocoding |
| `admin.backfillVenueTicketmaster` | Looks up a Ticketmaster venue id for every venue without one. | Ticketmaster Discovery |

Triggered from the in-app `/admin` page, which `notFound()`s for
non-admins (server-side check via `admin.amIAdmin`).

---

## Repository-level controls (configured in GitHub Settings)

These aren't enforced by the code in this repo — they're toggled in the
GitHub UI by the repo owner. Listed here so the full picture lives in one
place.

- Branch protection on `main`: PR required, status checks required, no
  force-push, no deletion.
- Secret scanning + push protection.
- Dependabot alerts (version-update config in `.github/dependabot.yml`).
- CodeQL default setup for JS/TS.
- Workflow permissions defaulted to read-only.
- "Allow GitHub Actions to create and approve pull requests" disabled.

---

## Tests

Coverage for the cost-bearing guardrails lives in:

- `packages/api/src/__tests__/llm-quota.test.ts` — defaults, env overrides, throw shape, per-user separation for `enforceLLMQuota` and `enforceBulkScanRateLimit`.
- `packages/api/src/__tests__/enrichment-router-quotas.test.ts` — every rate-limited tRPC procedure on the enrichment router, asserting `TOO_MANY_REQUESTS` once the bucket is exhausted, plus the zod `messageIds.max(50)` cap on `gmailProcessBatch`.
- `packages/api/src/__tests__/inbound-email.test.ts`, `inbound-extract.test.ts`, `email-forwarding.integration.test.ts`, `inbound-email-worker.test.ts` and `apps/web/lib/__tests__/inbound-email.test.ts` — the inbound-email signature (including the Worker's signer against the endpoint's verifier), headers checked before the body is read, the size cap, the daily message cap (also against a burst), the LLM-budget bounce, the retry on a Groq outage, dedup, importing a ticket once under concurrent calls, and address rotation.
- `apps/web/lib/__tests__/auth-allowlist.test.ts` — sign-in allowlist matching (open mode, exact email, domain match, case-insensitivity).

Run the whole unit suite with `pnpm test:unit`; for just the new
quota tests, `pnpm --filter @showbook/api exec node --import tsx --test src/__tests__/llm-quota.test.ts`.
