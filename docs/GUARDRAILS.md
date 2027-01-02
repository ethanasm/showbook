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
- **The durable tier** is backed by
  [`mcp-budget-governor`](https://www.npmjs.com/package/mcp-budget-governor)
  ([source](https://github.com/ethanasm/mcp-budget-governor)) over
  **Postgres** (`packages/api/src/budget.ts` and `spend.ts`; counters in
  `mcpbg_counters`, schema auto-created at first use the way pg-boss owns its
  schema). It holds everything that is counted per day or in dollars: the
  per-user daily spend meter, the Places sub-caps, the per-user Ticketmaster
  share, the per-user daily LLM call quota, the hourly bulk-scan quota and
  the global iTunes lookup guard. These survive restarts: a redeploy does not
  hand anyone a fresh day. Without `DATABASE_URL` (unit tests, offline dev)
  the same layer runs on an in-process backend.

  The library was extracted from vacation-price-tracker's rate limiter and
  ships as two packages — npm and PyPI — over one shared contract, so the
  counters here use the same key scheme and the same atomic operations that
  project's Python API uses. Its Postgres backend exists because of this
  adoption: showbook has no Redis, and the key scheme made a Postgres
  implementation viable (every key carries a UTC bucket, so a new window is a
  new row and expiry is garbage collection rather than correctness).

---

## Money: one user costs at most $0.50 a day

The rule: **one user may cost the operator at most
`SHOWBOOK_USER_DAILY_BUDGET_USD` (default $0.50) per UTC day, summed across
every paid API.** One user at their cap changes nothing for anyone else.
Groq and Google Places each also have a daily limit for the whole app
([Groq](#groq-limit-for-the-whole-app), [Places](#google-places-limit-for-the-whole-app)),
which users do share. Those two are the only paid APIs, so the worst day costs
$1 + $3 = $4 at the defaults, however many accounts there are. Implementation: `packages/api/src/spend.ts`.

### How the cap holds

- **Who pays is set once, at the edge.** The tRPC auth middleware, the REST
  routes that spend (`/api/gmail/scan`, `/api/venue-photo`, the performer and
  show image proxies) and user-triggered jobs run the request inside a *cost
  actor* (`cost-actor.ts`, AsyncLocalStorage). Code with no actor is the
  **system** actor.
- **Charging happens where the money is spent**, not in the procedures: in
  the Places client (`google-places.ts`), in `withLlmRetry` (`llm-call.ts`,
  the one funnel every Groq call goes through, the venue scraper included)
  and in the venue-photo proxy. A new procedure that calls Places or Groq is
  capped without doing anything.
- **Charges are taken before the call and gated.** A Places call consumes its
  list price atomically and is refused if it does not fit. An LLM call
  reserves a worst case (an upper bound on the prompt plus
  `max_completion_tokens`, or a full context window plus the model's maximum
  completion when the prompt is an image), then settles to the real token
  cost. Nothing is admitted on a promise to count it later, so concurrent
  requests cannot overshoot.
- **The meter fails closed.** If the counter store cannot be read or written
  (Postgres down, the `mcpbg_*` functions missing, a statement timeout), a
  paid call from a capped user or from the system is refused with the
  `deployment` daily-limit error and `spend.meter_unavailable` is logged at
  error level. The library default is the opposite (admit the call and count
  it in process memory), which for a money limit means unlimited spend
  during an outage, so every spend limit sets `failMode: CLOSED` and the
  governor is built without its in-memory fallback. Exempt accounts are stopped
  too: the app-wide Groq and Places limits cannot be checked either, and they
  apply to everyone. The count-based limits (the AI call quota, the bulk-scan quota,
  the iTunes limit, the Ticketmaster and setlist.fm shares) count in process
  memory while the store is down (`admitCount` in `budget.ts`): weaker than
  Postgres, since a restart clears it, but still a limit. The per-minute
  search limits never touch the database.
- **A retry is charged again.** The Places client retries a dropped
  connection, and the first request may already have been billed, so each
  retry takes a new charge first and is not sent if the charge is refused.
- **Nothing spends for an account that does not exist.** `runAsUserId` throws
  for a user id with no row, and a queued job whose user was deleted before it
  ran ends without calling anything.
- **A refusal is one error shape.** `DailyLimitError` (tRPC
  `TOO_MANY_REQUESTS`, HTTP 429) with `error.data.dailyLimit = { limit,
  resetsAt }`, where `limit` is `spend`, `places`, `ai`, `ticketmaster` or
  `deployment`. Web and mobile render one "daily limit reached" state from
  it. Counters reset at midnight UTC.

### Price table

List prices, charged in full with no free-tier credit assumed. Read from the
providers' pricing pages on 2026-12-12; if a price changes, change it in
`PAID_SKUS` (`spend.ts`) or `GROQ_MODELS` (`budget.ts`).

| Call | Billed as | List price | Where charged |
|------|-----------|-----------|---------------|
| Places autocomplete request | Autocomplete Requests | $2.83 / 1,000 | `autocomplete()` |
| Places details (`location,addressComponents,photos`) | Place Details Essentials | $5.00 / 1,000 | `getPlaceDetails()`, `getPlaceLocation()` |
| Places photo media fetch | Place Details Photos | $7.00 / 1,000 | `/api/venue-photo/[venueId]` |
| Places details, `photos` only | Place Details Essentials (IDs Only) | $0 | not charged (`getPlacePhoto()`) |
| Groq `openai/gpt-oss-120b` | per token | $0.33 in / $0.71 out per 1M | `withLlmRetry` |
| Groq `qwen/qwen3.8-27b` (vision) | per token | $0.80 in / $4.00 out per 1M | `withLlmRetry` |

The details field mask is pinned by a test. Google bills a details call at
the highest SKU among the fields requested, so adding one Pro field
(`displayName` was the one that used to be there) re-prices every call from
$5 to $17 per 1,000 and makes the meter under-count.

### Places sub-caps

Google Places is where the cost review found the exposure (about $850 a day
from one scripted user), so on top of the dollar cap each user has daily
counts of its own:

| Sub-cap | Default | Env override | Worst case per user per day |
|---------|---------|--------------|-----------------------------|
| Autocomplete requests | 100 | `SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY` | $0.283 |
| Details / geocode lookups | 20 | `SHOWBOOK_PLACES_DETAILS_PER_DAY` | $0.100 |
| Venue photo loads | 20 | `SHOWBOOK_PLACES_PHOTOS_PER_DAY` | $0.140 |

A user who exhausted all three would have spent $0.523 on Places, so at the
default $0.50 the dollar cap stops them just before the last sub-cap does.
What else keeps Places cheap:

- A photo that has loaded is kept by the browser or the app and isn't paid for
  again while it is there (a day at most on the web). The server keeps no copy,
  so each person's first load is paid.
- **Session tokens end to end.** Web and mobile make one token per search-box
  session and send it with every keystroke request and with the details call
  that ends the session, so Google bills the session as a unit (the first 12
  requests of a session, nothing after). The server-side geocoder does the
  same for its autocomplete + details pair. The meter still charges every
  request at list price; the session only lowers the real bill.
- **Essentials-only details.** The venue's name comes from the autocomplete
  suggestion the user picked, not from the details call.
- **No lookup for a venue that is already known.** Venues are shared rows. A
  venue with a stored place ID and coordinates is never looked up again
  (`needsPlacesLookup` in `venue-places.ts`); `enrichment.placeDetails`,
  `enrichment.geocodeVenue` and `venues.createFromPlace` answer from the
  database when they can. A venue Places was asked about in the last 30 days
  is not asked about again, hit or miss (`venues.places_lookup_at`).
- **At the cap, geocoding degrades instead of failing.** Paths that only need
  coordinates fall back to Nominatim (free). Search-as-you-type and the photo
  proxy return the daily-limit error.
- **Stored data stays inside Google's caching terms.** Place IDs are kept
  indefinitely. Coordinates from Places are dated (`venues.google_coords_at`)
  and re-fetched by the nightly venue job before they are 30 days old. Photo
  bytes are not stored by the server.

### LLM

Every Groq call goes through `withLlmRetry`, so every one is charged at its
real token cost: chat-mode Add, playbill, flyer and festival-poster vision, PDF and
email extraction, the Gmail bulk scans (per message, on both the tRPC flow
and REST `/api/gmail/scan`), ticket dedup, the show-saved summary, the digest
and health-check preambles, and the venue scraper. The 50-calls-a-day quota
(`SHOWBOOK_LLM_CALLS_PER_DAY`) still applies to user-initiated calls; it is a
count, and the dollar meter is what bounds cost.

An image call reserves a full context window, because the size of an image in
tokens is not known up front: $0.17 for a festival poster and $0.14 for a
playbill or a flyer. The real cost is far lower and the rest is given back, but at the
default $0.50 cap a poster is refused once $0.33 is spent and a playbill once
$0.36 is.

What a call that does not end in a priced completion is charged:

- Groq answered with an error (4xx, 5xx, 429), or the connection never
  opened: nothing. No completion was produced, so nothing was billed.
- The client gave up waiting (timeout or abort): the whole worst-case
  reservation. Groq may have generated the completion anyway, and the cost
  cannot be known.
- A completion came back without a `usage` block: the whole worst-case
  reservation, for the same reason.

The Groq SDK clients are built with `maxRetries: 0`. The SDK would resend a
request that timed out, which can bill twice for one reservation.
`withLlmRetry` does the retrying instead: a 429 as often as the caller asks,
a 5xx or a refused connection up to twice, a timeout never. Only one attempt
can produce a completion, so one reservation covers them all.

### Groq limit for the whole app

`GROQ_DAILY_USD_LIMIT` (default $1) is the most the whole app may spend on Groq
in a UTC day. Every call reserves its worst case from it and settles to the real
cost, on top of the caller's own budget: users, exempt accounts and system work
alike, because they all bill the same Groq key.

- Past it, Groq calls are refused for everyone until midnight UTC (4 PM Pacific
  in winter, 5 PM in summer). The error has the `ai` kind, so web and mobile say
  AI-assisted features are paused and when they return. Crons degrade as they do
  at the system allowance, and a forwarded ticket email bounces with a note to
  send it again tomorrow. Places, Ticketmaster and everything else carry on.
- It is shared, so a few heavy users can pause AI for everyone. That is the
  accepted trade for a fixed bill. Background jobs draw on it too and no part
  is kept back for users: the nightly venue scraper runs at 05:00 ET, before
  the US day starts. Set a share for jobs once their real cost is known.
- Images stop first. A festival poster reserves $0.17, so posters are refused
  once $0.83 is spent or held, and five read at the same moment leave no room
  for a sixth until one finishes. The sixth waits up to 10 seconds for that and
  is then refused (`reason: in_flight`). A text call reserves far less and carries on.
- `limit.warning` with `limit: groq_spend_usd_day` fires at 80% of
  what finished calls cost, and the first refusal of the day logs
  `spend.rejected` with `limit: groq` at warn. A server killed mid-call leaves
  that call's worst case held until midnight UTC, which only the refusal shows
  (`settledUsdMicros` well under the limit).
- If the counter cannot be read, Groq calls are refused for everyone, exempt
  accounts included.

The $1 is a first guess (2026-12-28), to be reset from a week of real
`spend.paid_call` data. Changing it needs the variable and a restart, no release.
It must be above 0 (0 falls back to the default); 0.000001 pauses AI.

### Google Places limit for the whole app

`GOOGLE_PLACES_DAILY_USD_LIMIT` (default $3, about $90 a month) is the most the
whole app may spend on Google Places in a UTC day: autocomplete, details and
photos together, at list price. It works like the Groq limit: users, exempt
accounts and system work all draw on it, and it resets at midnight UTC.

- Past it, Places calls are refused for everyone with the `places` kind, so web
  and mobile say venue search is paused and when it returns. Venues already in
  Showbook still come up in search, a venue typed by hand still saves (its
  coordinates come from Nominatim, which is free), and venue photos that
  aren't already on the device show initials or a plain tint. Adding a region
  needs Google's city search: the web form takes coordinates by hand instead,
  the app has no other way.
- It is shared, so six users at the $0.50 cap use it up. The nightly
  venue job runs at 05:45 ET, inside the same UTC day as the US evening before
  it, and stops early when the limit is gone. Google coordinates are refreshed
  from day 25 of 30, so a venue can miss four nights before they are
  removed, and its map pin with them, until it is looked up again.
- `limit.warning` with `limit: places_spend_usd_day` fires at 80%, and the
  first refusal of the day logs `spend.rejected` with `limit: places` and
  `scope: app` at warn.
- If the counter cannot be read, Places calls are refused for everyone, exempt
  accounts included.
- The counter is in each stack's own database, so a dev or e2e stack given the
  same Google key has a $3 of its own.

Changing it needs the variable and a restart, no release. It must be above 0
(0 falls back to the default); 0.000001 pauses Places.

### System allowance

Work with no user behind it (the nightly venue job's Places calls, the venue
scraper, the digest and health-check preambles, Places lookups for venues
created by the nightly Ticketmaster ingest) draws on a fixed daily allowance,
`SHOWBOOK_SYSTEM_DAILY_BUDGET_USD` (default $2), never on a user's meter. Its
Groq and Places calls also count toward the app-wide limits above.
When it is used up those jobs stop for the day: the scraper and the venue job
stop with one warn, and the preambles fall back to their static text. The
nightly venue job is limited to 40 place-ID lookups and 60 coordinate
refreshes per run, $0.61 at list price.

### Exempt accounts

`SHOWBOOK_COST_EXEMPT_EMAILS` (comma-separated, case-insensitive, closed by
default) lists addresses that skip the daily limits: the dollar cap, the
Places sub-caps, the LLM call quota and the Ticketmaster share. They do not
skip the app-wide Groq and Places limits, and their calls count toward them. Their spend
is still metered so the operator can see it, and it is not counted toward the
backstop below. The exemption is re-derived from the stored email on every
request. The list lives in the deployment's env; do not commit addresses.

### Admission gate

`SHOWBOOK_MAX_USERS` (default 100) is how many accounts the deployment will
create (`apps/web/lib/admission.ts`, applied in the web sign-in callback and
in `/api/auth/mobile-token`). An address that already has an account is
always admitted unless the operator un-approved it, an exempt address is
always admitted and is not counted, and anyone else is admitted only while
the count of approved accounts is under the limit. Once subscriptions are sold for
real only those with one are counted (`packages/api/src/places.ts`), because an
account that is locked can't cost anything. The few that are free for good aren't counted. Someone who signed up earlier can still subscribe past the limit; the
deployment-wide backstop bounds what that costs. A refused
sign-in sees "not taking new accounts" on web and mobile.
`AUTH_ALLOWED_EMAILS` / `AUTH_ALLOWED_DOMAINS` run first and mean what they
always meant; leave them unset to open sign-in to anyone, up to the limit.

Resend's free plan sends 100 emails a day and 3,000 a month, and the daily
digest is on for a new account. Move to a paid plan (and raise
`RESEND_DAILY_EMAIL_LIMIT` / `RESEND_MONTHLY_EMAIL_LIMIT`) before the
deployment gets close to 100 accounts.

### Approval

Every account has an `approved` flag (`users.approved`, default true). An
admin can turn it off from the admin page (`admin.setUserApproved`). The flag
is read again on every request, the same way the allowlist is: the tRPC auth
middleware answers UNAUTHORIZED, the cookie session is dropped in the NextAuth
jwt callback, a mobile bearer is refused on the REST routes, and a new sign-in
is refused. So an un-approved account stops working on its next request, with
no restart and no token to revoke. Un-approved accounts do not count toward
`SHOWBOOK_MAX_USERS`. An admin cannot un-approve their own account.

### Demo account

`SHOWBOOK_DEMO_ENABLED=1` adds "Try the demo" to the home page on web and
the sign-in screen on mobile: one shared account anyone can open without signing in
(`packages/api/src/demo.ts`; off by default). What bounds it:

- Every protected mutation is refused in the tRPC auth middleware
  (`DemoReadOnlyError`, `data.demoReadOnly` on the wire), so a visitor
  changes nothing the next one sees. New mutations are covered without extra
  code; an integration test walks the whole router.
- Two mutations are let through because they only look something up:
  `enrichment.parseChat` and `enrichment.fetchTMEventByUrl` (`DEMO_LOOKUPS`),
  so a visitor can fill in the Add form. They are charged to the demo user's
  one daily cap below, so a busy visitor can use it up for everyone else.
- Gmail, Spotify and Apple Music answer "off" for it in `getUserAccess` whatever the admin
  page says, and it cannot authorize an MCP client. A new REST route that
  writes, or that connects an outside account, must refuse it too
  (`isDemoUserId` from `@showbook/shared`).
- It is one user to the spend meter and the Ticketmaster share: all visitors
  together cost at most one user's daily cap. It takes one of the
  `SHOWBOOK_MAX_USERS` places, which keeps the worst-day arithmetic true as long as the
  demo is first opened before the deployment is full: creating it doesn't
  check the limit.
- It loads no Google venue photos (`demoSkipsVenuePhoto` in
  `apps/web/lib/venue-photo-fetch.ts`): the photo route answers 404 and web and
  app show the venue's initials. Pictures that are free still load.
- Opening it is limited to 10 a minute per IP. Sessions last a day, and
  switching the variable off ends them on their next request.
- Its web cookie has no `sub`. Auth.js links a new Google account to the user
  the current cookie's `sub` names, so with one, "Sign in with Google" from
  inside the demo would attach that person's account to the demo user.

The show list lives in `packages/api/src/demo-data.ts`. The shows are real: each
has its real date, venue, lineup and setlist, with the source in a comment, and
only seats, prices and notes are sample data. Artists are matched by MusicBrainz
id, so a name several artists share can't bring in the wrong one. On the first
visit of each San Francisco day the demo is brought up to date: a ticket becomes
a past show after its date (the nightly jobs then fetch its setlist), a watched
show drops off, and when fewer than six shows are ahead, real Ticketmaster
listings at the same venues fill in. `demo.running_low` (warn) means even that
wasn't enough.

### Spend report

The meter's counters are rows in `mcpbg_counters`, one per user per UTC day,
and a closed day's rows stay in the table. `dailySpendReport`
(`packages/api/src/spend-report.ts`) reads them for a given day. Two things
use it:

- The admin page lists every account with today's spend against the cap,
  whether it hit the cap, and whether it is exempt (`admin.listUsers`).
- The morning health email (07:00 ET) has a "Paid API spend" section for the
  previous UTC day: the total, the part spent by background jobs, the five
  users who spent the most, and every user who hit the cap
  (`packages/jobs/src/health-check/spend.ts`).

The first call the dollar cap refuses for a user in a UTC day logs
`cost.cap.reached` once and writes a marker row, which is how the report
knows who hit the cap. The health job deletes counter rows that expired more
than 14 days ago.

### Deleting an account doesn't reset its limits

Every per-user meter is keyed by user id, and signing up again makes a new id.
So deleting an account copies its open counters under a keyed hash of the email
and of each sign-in, and a new account with the same email or sign-in starts
from them (`packages/api/src/limit-carryover.ts`). It copies whatever counter
is keyed by the user, so a new limit needs nothing extra.

- **What is kept:** the hashes and the numbers, as `deleted:...` rows in
  `mcpbg_counters`. They stop counting at midnight UTC at the latest, and
  `prune/nightly` deletes them at 02:00 ET. The health check does so again at
  07:00 ET, so none lasts two days even if one of the two fails.
  `/privacy` and `/account-deletion` say so; keep them in step.
- **Not the trial's or the free pass's record.** `used_trials` is for people who
  had a trial or used a free pass on an account they deleted, and is kept as long
  as those are offered. The hashes are made the same way
  (`identity-hashes.ts`), with a different key for each, so they can't be matched.
- **Work still running** for the deleted account can't spend: the account's
  cost actor is closed when the deletion starts (`closeCostActor`). An AI call
  in progress at that moment is carried over at its worst-case price, so the
  new account can start up to $0.17 too high until midnight UTC.
- **It never blocks anyone.** If the counters or `TOKEN_KEY` can't be used,
  the account is still deleted, or made, and `limits.carry_failed` is logged.
- **Not covered:** someone who signs up with another email and sign-in, which
  an Apple relay address can be; and limits outside this meter: the per-minute
  and per-hour ones in memory, and the forwarded emails per day.
- The spend report counts the carried dollars for the old account and for the
  new one, so that day's total reads too high.

### Deployment backstop

`paid_spend` sums the capped spend of every user plus the system, with a cap
derived from config: `SHOWBOOK_MAX_USERS` x `SHOWBOOK_USER_DAILY_BUDGET_USD`
+ `SHOWBOOK_SYSTEM_DAILY_BUDGET_USD`. It cannot trip unless a gate above it
is broken (a bug, or more accounts than the admission gate should have let
in), and at the defaults the Groq and Places limits stop spending long before
it. If it does trip, every capped actor is refused until midnight UTC and
`spend.backstop.tripped` is logged once. The older all-users LLM
ceiling, `SHOWBOOK_LLM_DAILY_BUDGET_USD`, is no longer read; `GROQ_DAILY_USD_LIMIT`
is the app-wide Groq limit now.

### Outside hard stop: Google Cloud console quotas

Everything above is this application limiting itself. The stop that does not
depend on this code is a per-day quota on each Places method in the Google
Cloud console: **Google Maps Platform > Quotas**
(`console.cloud.google.com/google/maps-apis/quotas`), select **Places API
(New)**, and lower the **requests per day** quota of each method. Google's
own guidance is that lowering the per-day quota is how to put a hard cap on
an API. Google's daily quotas reset at midnight Pacific time; the in-app
counters reset at midnight UTC.

Values that never refuse a user inside their own limits, at the defaults (100
users, default sub-caps):

| Quota (as named in the console) | Requests per day | How the number is built | Worst case at list price |
|---------------------------------|------------------|-------------------------|--------------------------|
| `AutocompletePlacesRequest per day` | 10,500 | 100 users x 100, plus 40 from the nightly job, plus headroom for exempt accounts | $29.72 |
| `GetPlaceRequest per day` | 4,000 | 100 users x 20 paid, 100 paid from the nightly job, and the nightly photo-name refresh, which is one free IDs-only call per venue that has a place ID | $20.00 if every call were billed Essentials |
| `GetPhotoMediaRequest per day` | 2,100 | 100 users x 20, plus headroom for exempt accounts | $14.70 |

With the app's own $3 limit in place, a much lower set is enough: 1,100
autocomplete, 800 details and 450 photos a day. Each is a little more than $3
buys of that method alone, so Google never refuses before the app does, and
together they bound a day at about $10. The details number leaves room for the
nightly job's free photo-name calls (about 170 in December 2026) and has to
grow with the venue table. Going lower has a cost: a search Google refuses
comes back empty, so people see "no results" instead of "paused".

The table's values bound Places at about $64 a day even if every in-app limit failed. With
fewer accounts than `SHOWBOOK_MAX_USERS` in use, start lower and raise the
values as accounts are added: a quota below users x sub-cap only means Google
refuses before the app's own counters do. The details number also has to
grow with the venue table (one free call per venue with a place ID every
night): a refused call reads as "no photo", so if `missing` in the nightly
`venue.photo.done` summary jumps toward `total`, the quota ran out part-way
through the run. To stay inside Google's
monthly free allowance instead (10,000 autocomplete requests, 10,000
Essentials details calls, 1,000 photos), divide each by 31 as Google's
documentation suggests: about 320 autocomplete and 32 photos a day, and for
details 320 plus the number of venues with a place ID.

Also restrict the API key itself to Places API (New) under **APIs & Services
> Credentials**, so a leaked key cannot be used against other Maps products.

---

## Auth and session gates

| Gate | Where | Behaviour |
|------|-------|-----------|
| Sign-in allowlist | `apps/web/lib/auth-allowlist.ts`, wired in `apps/web/auth.config.ts` | If `AUTH_ALLOWED_EMAILS` and `AUTH_ALLOWED_DOMAINS` are both unset → open sign-up. If either is set → sign-in callback denies anyone not on the list. |
| Admission gate | `apps/web/lib/admission.ts`, wired in `apps/web/auth.ts` and `apps/web/app/api/auth/mobile-token/route.ts` | Runs after the allowlist. New accounts are created only while fewer than `SHOWBOOK_MAX_USERS` (default 100) approved accounts exist; existing approved accounts and `SHOWBOOK_COST_EXEMPT_EMAILS` addresses always pass. An account the operator un-approved is refused. See "Admission gate" above. |
| Approval | `users.approved`, read in `packages/api/src/trpc.ts`, `apps/web/auth.ts`, `apps/web/app/api/trpc/[trpc]/resolve-session.ts` and the Gmail routes | An admin can un-approve an account. It is refused on its next request on every path (tRPC, cookie session, mobile bearer, sign-in). See "Approval" above. |
| Gmail and Spotify switches | `packages/api/src/user-access.ts`; `gmailProcedure` / `spotifyProcedure` in `packages/api/src/trpc.ts`; `apps/web/app/api/gmail/*`, `apps/web/app/api/spotify/*`; `packages/api/src/spotify-tokens.ts` | Each account has a Gmail switch (on for a new account) and a Spotify switch (off for a new account). Without the switch the OAuth start and callback routes, the Gmail scan route and the Gmail and Spotify procedures refuse (403 / FORBIDDEN), and the Spotify token helpers answer "not connected", which also covers the crons and mobile playback. See "Gmail and Spotify access" below. |
| tRPC `protectedProcedure` | `packages/api/src/trpc.ts` | Every mutation/query in the app routers requires a valid session. |
| tRPC `adminProcedure` | `packages/api/src/trpc.ts`, `packages/api/src/admin.ts` | Operator-only mutations. Requires `ctx.session.user.id` to resolve to a `users.email` listed in `ADMIN_EMAILS` (comma-separated). Closed by default — empty/unset → no admins. Email check is case-insensitive and re-derived from the DB on every call. |
| `/api/test/*` triple gate | `apps/web/app/api/test/_guard.ts` | Refuses to run unless **all three** are true: `NODE_ENV !== 'production'`, `ENABLE_TEST_ROUTES === '1'`, and the active DB name matches `TEST_DATABASE_NAME` (default `showbook_e2e`). |
| iCal feed authorization | `apps/web/app/api/shows/[id]/ical/route.ts`, `apps/web/app/api/announcements/[id]/ical/route.ts` | Show feeds require the requesting user to own the show. Announcement feeds require an active follow on the linked venue or performer. |
| Venue-photo proxy | `apps/web/app/api/venue-photo/[venueId]/route.ts` | Requires a session. Each fetch of a Google Places photo is charged to the session user ($7 / 1,000) and counted against their photo sub-cap (20 a day) and the app's daily Places limit; over either it answers 429 with the daily-limit body. The demo account gets a 404 and is never charged. Responses are cached by the browser, so a photo a user has already loaded is not fetched again. |
| Gmail scan REST | `apps/web/app/api/gmail/scan/route.ts` | Requires a session. Counts against the daily LLM call quota and runs as the session user, so every message's Groq call is charged to their meter. A scan that hits the cap stops and returns what it found. |
| Performer / show image proxies | `apps/web/app/api/performer-photo/[performerId]/route.ts`, `apps/web/app/api/show-cover/[showId]/route.ts` | Require a session. Their lazy Ticketmaster lookups run as the session user and draw on that user's daily Ticketmaster share; a lookup that finds nothing is not repeated for 24 hours. |
| Inbound email | `apps/web/lib/inbound-email.ts` (route `/api/inbound-email`), `packages/api/src/inbound-email/signature.ts` | No session: called by the Cloudflare Email Worker. 404 unless `INBOUND_EMAIL_DOMAIN` and `INBOUND_EMAIL_SECRET` are set. Every request must carry an HMAC-SHA256 over timestamp, envelope recipient and body hash, within five minutes; anything else is a 401. The headers are checked before any of the body is read (present, timestamp in the window, signature shaped like one), and reading stops at the size cap. The user is resolved from the unguessable token in the recipient address; an unknown or rotated address gets the same 200 as a real one, so addresses cannot be probed. |
| MCP bearer tokens | `packages/mcp/src/http.ts`, `packages/mcp/src/oauth/store.ts` | `/api/mcp` requires an OAuth access token minted through the `/oauth/authorize` consent page (Google session + the same allowlist). Every request re-checks token expiry, grant revocation and the allowlist. Tool calls run as that user through `appRouter.createCaller`, so `protectedProcedure` and every per-procedure limit below still apply. A reused authorization code or refresh token revokes the whole grant. |

---

## Gmail and Spotify access

Two integrations are limited by the provider, not by cost, so each has a
per-account switch the operator controls (limits checked 2026-12-12):

| Feature | Provider limit | Showbook limit |
|---------|----------------|----------------|
| Spotify (connect, import followed artists, export playlists, playback) | An app in Spotify's development mode works for at most 5 users in total, each added by hand in the Spotify developer dashboard, and the app owner needs Premium. Extended quota is only granted to organisations with 250,000 monthly active users. | `SHOWBOOK_SPOTIFY_MAX_USERS`, default 5 |
| Gmail scan (`gmail.readonly`, a restricted scope) | Google caps an app at 100 users until it passes restricted-scope verification, which includes a yearly CASA security assessment. | `SHOWBOOK_GMAIL_MAX_USERS`, default 100 |

- The switches are `users.spotify_enabled` and `users.gmail_enabled`.
- Spotify is off for a new account, because 5 is far below the number of
  accounts a deployment admits. The operator picks who gets it. Migration
  0069 turned it on for the accounts that had connected Spotify when it ran
  (a row in `user_spotify_tokens`), so nobody lost a connection they had and
  accounts that never connected do not take a slot.
- Gmail is on for a new account. `SHOWBOOK_MAX_USERS` defaults to 100,
  the same as Google's limit, so the admission gate already keeps the count
  inside the limit and no per-account step is needed. The switch is there to turn
  Gmail off for one account, and the admin page shows the count against 100.
  A deployment that raises `SHOWBOOK_MAX_USERS` above
  `SHOWBOOK_GMAIL_MAX_USERS` has no automatic stop at 100: get the app
  verified first, or keep the account limit at or under it. At 100 there is
  no slack: exempt and un-approved accounts are not in the admission count,
  but Google counts everyone who ever granted the scope.
- An admin sets them on the admin page (`admin.setUserFeature`), which shows
  how many accounts have each one against its limit. Turning a switch on past
  the limit is refused (CONFLICT); the count and the update are one SQL
  statement, so two admins cannot both take the last place. Turning one off
  always works. The Spotify backfill can leave more accounts on than the
  limit allows; nothing is switched off automatically, the admin page shows
  the overshoot.
- Enforcement is on the server: `/api/gmail`, `/api/gmail/callback`,
  `/api/gmail/scan`, `/api/spotify`, `/api/spotify/callback`, the four Gmail
  procedures on the enrichment router, the Spotify import and playlist
  procedures, and the Spotify token helpers. The clients never name Spotify to
  an account without the switch (`account.access`,
  `spotify.connectionStatus.enabled`), and no public page does
  (`spotify-hidden.spec.ts`). That is about what people see and is not the
  gate. The Gmail entry points are not hidden; an account whose Gmail switch
  an admin turned off gets the refusal message.
- Turning the Spotify switch off (or un-approving the account) stops the
  stored connection being used at once, and the daily
  `spotify/purge-revoked-tokens` job (02:00 ET) deletes it with the user's
  other Spotify data. Turned back on before that run, the connection still
  works; after it, the user connects again.
- The switch is Showbook's side only. For Spotify the operator also has to
  add the person's Spotify account under User Management in the Spotify
  developer dashboard, or Spotify itself refuses them.
- Each user also has their own switch for Spotify and for Apple Music in
  Settings (`users.spotify_on`, `users.apple_music_on`, both on by
  default). Off hides the service and refuses its calls like the operator's
  switch does, but keeps the connection; only disconnecting deletes it.

Apple Music has no user limit and costs nothing, so there is no operator
switch: it is on for everyone once `APPLE_MUSIC_*` is set. Its procedures
carry per-user rate limits, because the developer token is shared.

Connecting from the mobile app goes through a browser with no Showbook
session. The app gets a sealed ten-minute ticket naming the account, and the
browser returns a sealed claim that only that account can hand back
(`packages/api/src/connect-ticket.ts`), so a planted link can't attach one
person's music account to another person's Showbook.

---

## Subscription

Everything in the app needs a trial or a paid subscription. Built, but switched
off. The rules are in `packages/api/src/subscription.ts`; the shapes and
wording the website and the phone app share are in
`packages/shared/src/subscription.ts`.

`BILLING_MODE` (`billing/mode.ts`) is `off`, `test` or `live`. While it is off nothing is
locked, no screen mentions it, and only the data download reads the subscription table.

- **`test`** charges nothing: with the keys below the website sells through Stripe's
  sandbox, and without them the subscribe page changes a pretend subscription. The iPhone
  app buys from Apple's sandbox once `REVENUECAT_IOS_PUBLIC_KEY` is set as well. It is
  refused on a `showbook_prod` database and with a Stripe key that isn't a test key.
- **`live`** charges real money on the website, in the US only. It is refused anywhere but on a
  `showbook_prod` database, and unless `STRIPE_SECRET_KEY` is a live key and the RevenueCat
  keys and all three webhook secrets are set. There are no pretend subscriptions. The
  iPhone app sells nothing until `REVENUECAT_IOS_PUBLIC_KEY` is set. Nothing here
  refunds by itself while the website sells only in the US.
- **A mode that is refused counts as off,** and logs `subscription.mode_refused` with the
  reason. So does any other value, and either mode with a `BILLING_FREE_BEFORE` or
  `BILLING_FREE_EMAILS` that can't be read. Nobody can then be locked out with no way to pay.

The demo account is never locked.

- **Open without paying:** signing in, the demo, the public pages (terms and
  privacy included), subscribing, downloading your data, and deleting your shows
  or account. Apple requires in-app account deletion whatever an account paid.
- **Locked by default.** `enforceAuth` in `trpc.ts` refuses every signed-in
  procedure that isn't in `OPEN_PROCEDURES`, except the admin ones, which only
  the operator can call. The plain API routes call
  `subscriptionRefusal`, which answers 403; `subscription-routes.test.ts` fails
  when a route that reads the session neither calls it nor is listed as open.
  Connected assistants go through the same procedures. Forwarded tickets bounce
  with the reason, the daily email isn't sent, and Gmail and Spotify count as
  switched off.
- **A refusal** is a `FORBIDDEN` with `data.subscriptionRequired`
  (`isSubscriptionRequired`), not a `TOO_MANY_REQUESTS`, which the clients retry.
  Both apps answer it by showing the subscribe page.
- **The subscription belongs to the Showbook account**, not a device or an Apple
  ID. The website and the phone app read the same `subscription.status`, so
  paying on one opens the other.
- **One row per account, store and sandbox flag** in `user_subscriptions`, so
  paying in one store never overwrites the other. The app is open while any row
  is running, and only this app's own product ids count.
- **Nothing is deleted when it ends.** The shows stay, and are back as soon as
  the account subscribes again.
- **The trial** is `BILLING_TRIAL_DAYS` (14), once a person: `used_trials` keeps
  a keyed hash of the email and each sign-in, and outlives the account. A new
  `TOKEN_KEY` forgets them all. The subscribe page
  names the day of the first charge, the price and how to cancel above the button.
- **A failed payment gets no extra time.** Access ends when the days already paid
  for do, or on the trial's last day, on the website and the iPhone alike. The state
  is then `unpaid`: the store is still trying, so the subscribe page asks for a new
  payment method and refuses a second subscription. It opens again once the payment
  goes through, and becomes `ended` when the store gives up or it is cancelled.
- **A renewal gets 24 hours to arrive.** Stripe charges an hour or more after the
  period ends, so a subscription that will renew, with no failed payment, stays
  open a day past its date.
- **Android sells nothing.** There is no Google Play payment, so the Android app
  says so and shows no price.
- **Free for good:** accounts created before `BILLING_FREE_BEFORE`, and those whose email is
  in `BILLING_FREE_EMAILS` (separated by commas, capitals ignored). They never see the subscribe page or a
  checkout, count as neither subscribers nor trials, and keep the daily limits. The
  addresses are a server setting because this repository is public: never write one in
  code, tests or docs. An account only ever has an address that Google or Apple
  verified, and an Apple Hide My Email address matches nothing. List only Gmail or
  Google-hosted addresses: another one can change hands (`apps/web/lib/email-linking.ts`).
- **Free and test accounts are marked when they sign in.** `auth.signin` and `auth.mobile_signin`
  carry `free: true` for accounts that are free for good and for those in `BILLING_TEST_EMAILS`, so
  that the money dashboard can leave them out. That setting only changes the log line: a test
  account on it subscribes and pays like anyone else. It matches the address the account holds, so
  list the relay address of one made with Hide My Email. An account that is free for good is marked
  even while a subscription it bought earlier still runs. Keep these addresses out of the repository too.
- **Live mode doesn't open sign-in.** `AUTH_ALLOWED_EMAILS` still decides who may sign in. The terms, privacy
  and account deletion pages say "not open yet" until live mode is on and that list is
  empty (`apps/web/lib/subscriptions-open.ts`). Change their "Last updated" date that day.
  Until then everyone on the sign-in list has to be on the free list too: anyone else would be
  charged while the pages say that nobody is.

### Paying on the website

Code: `packages/api/src/billing/`, `apps/web/lib/billing-webhooks.ts` and
`billing-return.ts`. It needs `STRIPE_SECRET_KEY`, `REVENUECAT_SECRET_KEY` and
`REVENUECAT_STRIPE_PUBLIC_KEY`; each webhook answers 404 until its own keys are set.

1. `subscription.checkout` refuses an account that already has access, then opens
   Stripe Checkout. It also refuses when Stripe's price isn't the one shown.
2. The return page (`completeCheckout`) and Stripe's webhook (`subscriptionChanged`)
   read the subscription from Stripe and save it. **That row alone decides access to
   what was bought on the website,** in the iPhone app too.
3. Then the webhook tells RevenueCat (`billing/tell.ts`), which keeps the record of who
   paid. While RevenueCat hasn't taken it, or doesn't list a purchase that Stripe just said is paid for, the row
   keeps `untold_since`, Stripe gets a 503 and sends the event again, and access
   stays as it is.
4. Every later change is read by `syncAccount`: Stripe's purchases from Stripe, Apple's
   from RevenueCat. RevenueCat's webhook, the return from Stripe's billing page and
   `billing/check-subscriptions` (every 15 minutes) call it. That check also tells RevenueCat
   what it still hasn't heard, under the same rules, and covers anyone who opened the payment page in the
   last three days with nothing recorded. A webhook's own contents are never trusted. An
   Apple purchase missing from the answer runs to its own end date.

- **Stripe's billing page has no list of past invoices** (`PORTAL_SETTINGS` in `billing/stripe.ts`).
  A failed bill paid from it leaves the old card on the plan, so the next renewal fails
  too. "Pay and save" on the plan's own page changes the card. Link still emails every invoice.
  The settings go to Stripe the first time someone opens that page after a restart, so deploying a
  change to them changes live Stripe: try it in the sandbox first.
- **A link to that page works in any browser** (`browser_binding` is off), because a payment app such
  as Cash App can come back in a different one. The link is made when someone presses the button and
  opens in the same tab. Never email, log or store it. Stripe recommends turning the setting on; we
  leave it off because that breaks those payments.
- **One Stripe account sells several apps, and test servers share a sandbox.**
  What Showbook makes carries `app` and `server` (`NEXTAUTH_URL`), and subscriptions
  marked otherwise are ignored.
- **RevenueCat takes one request at a time for a purchase** and answers 429 to a second.
  So one post at a time for each account, with a claim in the row (`telling_until`) that
  runs out by itself. After a 429 it waits 1 second, then 3, or what `Retry-After`
  says, and gives up after 10 seconds in all.
- **A full refund of the current period's payment** ends access at once, on Stripe's
  `charge.refunded`. The subscription's id is saved in `refunded_ids` before it is
  cancelled in Stripe and RevenueCat is told, and nothing opens it again: not a late
  `invoice.paid`, nor RevenueCat calling it active. Only a new subscription does. Part of a
  payment, or an earlier period's, changes nothing and logs `billing.refund.ignored`,
  so that someone looks at it in Stripe.
- **Deleting an account** cancels everything Stripe lists for it first. If Stripe or
  RevenueCat is down, `billing/close-account` keeps trying; if billing is off or
  the job can't be queued, the account isn't deleted. A checkout paid afterwards
  is cancelled when Stripe reports it. Apple's can only be cancelled with Apple.
- **Where the website sells:** only in the US for real money, and in test mode in the EU and
  the UK too. Both lists are in `billing/regions.ts`. Cloudflare's country header decides, on the server too:
  dollars, pounds, the own money of the six EU countries without the euro, or euros in
  the other 21 and the EU territories. Elsewhere the
  page shows no price. A sale billed somewhere else stands, and logs
  `billing.sold_elsewhere` with the country and no account, so that someone looks at it before
  the trial ends. `billed_in` in `user_subscriptions` says whose it is. Someone already
  subscribed keeps everything wherever they are.
- **Prices** are in `subscription.ts`. Before every checkout Stripe's price is read
  again, and it is refused unless the amount and the tax setting are exactly the
  ones shown: tax on top in dollars, VAT inside in the others. The button
  says that it leads to paying and names the price.
- **Withdrawing** (`billing/withdraw.ts`; test mode only while real sales are US only) is a
  right in the EU and UK, apart from cancelling:
  for 14 days after subscribing, after the first payment and after each yearly
  renewal. Anyone billed in the EU or UK, or paying in anything but dollars, has it. After
  a second step it queues `billing/withdrawal`, refunds the last payment, cancels in
  Stripe at once and ends access. The job repeats all of that if the request failed
  half-way, sends the email, and looks again for two weeks while a payment is still
  open or Stripe refuses the refund. After a refusal the email says that the money is
  still owed, or that the bank decides when the payment is disputed, and a second one
  follows once it is refunded. Each refusal fails the morning health check, so
  someone looks well before the 14 days the law gives for paying back. The trial stays used. Paying, withdrawing and subscribing again has no
  limit. Apple handles its own.
- **Before the EU and UK can pay for real,** which is planned for after the launch, add their
  countries to `SOLD_FOR_REAL` in `billing/regions.ts`, and add the countries, currencies and
  right to withdraw to `/terms`, which says US only. That goes by where the visitor is:
  someone from there who is abroad or on a VPN can already buy, in dollars. The website doesn't
  offer them to withdraw in live mode, and no UK reminder goes out, until their country is in that list. So when
  `billing.sold_elsewhere` names one of these countries, someone tells the buyer about
  their 14 days, and cancels and refunds in Stripe if they ask.
  The UK also needs someone to email the notice of the new 14
  days after the first payment and each yearly renewal, and a confirmation within
  24 hours of cancelling. Nothing here sends those yet, and whether Stripe does is
  untested.
- **Yearly buyers in the UK get our own reminder** 10 days before the trial ends and 35
  days before each renewal, on top of Stripe's: `billing/reminders.ts`, sent by the
  `billing/renewal-reminders` job every three hours. The subscribe page names those days, so
  `YEARLY_REMINDER_DAYS` sets both. How many days before Stripe's own come isn't known
  yet, and the page has to say that for a monthly plan too before the UK opens.
- **Every EU country without the euro has its own price.** Without one Stripe's page
  converts ours, at its own rate and for a fee, and Managed Payments refuses to switch
  that off. It can still happen to a buyer who is somewhere else than Cloudflare says. The
  subscription then stays in our currency, and a refund goes back in what was paid.
- **A subscription whose payment failed isn't reported.** RevenueCat refuses it
  (400, code 7103) and goes on listing it as it was.
- **The webhook listens to `customer.subscription.created`, `.updated` and
  `.deleted`, `invoice.paid` and `charge.refunded`.** Never add `invoice.created`:
  Stripe holds up every app's renewals while one endpoint for it doesn't answer. Nor
  `checkout.session.completed`. Stripe's page shows only a green
  tick until every endpoint for that one on the Stripe account has answered, or for
  10 seconds, so an endpoint of another app that is down slows ours too.
- **The thank-you** shows once, on the first page after subscribing
  (`ThanksForSubscribing.tsx`; on the phone `SubscriptionGate.tsx`).
- **Before anyone can pay for real,** add `subscription.mode_refused` and the `billing.*`
  events in `CRITICAL_EVENTS` to the "Critical event" Axiom monitor.
- **Checkout is refused unless Stripe's answer says Managed Payments is on.** Without it we
  would be the seller and owe the sales tax.
- **Closing a paying account for abuse** (un-approving it) doesn't stop its payments, and the
  person can no longer sign in to cancel. Cancel a website subscription in Stripe as well,
  and tell someone who pays through Apple to cancel there.
- **`/terms` repeats these rules** (trial, renewal, failed payments, refunds, what locks), so a
  change to one changes that page too.
- **Limits:** 20 checkouts, billing-page openings and iPhone refreshes per person per 10 minutes, and
  60 for returns, because a waiting page asks every 15 seconds.

### Paying on the iPhone

Code: `apps/mobile/lib/apple-purchases.ts` and
`apps/mobile/components/useApplePurchase.ts`, over RevenueCat's
`react-native-purchases`. It needs the website's three keys, which read back what
was bought, and `REVENUECAT_IOS_PUBLIC_KEY`.

- **The server hands the app its key** in `subscription.status`. The key is public.
  So the server decides whether its phones can buy, the same build works against a
  test copy, and with the subscription off the library is never loaded.
- **The app decides nothing.** Before Apple's sheet opens it calls
  `subscription.refresh`, so nobody who paid on the website pays again. Afterwards
  it calls it again, a few times. If RevenueCat still doesn't list the purchase, the
  button goes away and the screen says not to subscribe again; the webhook or
  "Check again" opens the account. It also closes a Stripe payment page left open in
  a browser, and cancels a Stripe subscription whose payment failed. While that one is
  still being tried it refuses instead. One waiting for a parent can be given up.
- **Purchases belong to the Showbook account.** The app starts RevenueCat with the
  account's id and never signs out of it, because that would make an anonymous
  customer who is then given the renewals. The next account signs in over the last.
  Apple hands a renewal to whichever account the library runs for, so the app also
  starts it for anyone who already pays through Apple.
- **Moving a subscription to another account is undecided.** RevenueCat's default
  moves a running Apple subscription to the Showbook account that buys or restores
  last. The setting is "Transferring purchases seen on multiple App User IDs" (Project
  settings). It stays on the default until the sandbox test below. With "Transfer if
  there are no active subscriptions" someone who tries it reads that the subscription
  belongs to another Showbook account.
- **The price and the trial are Apple's.** The screen shows the App Store's own
  price in its own money, and a trial only when Apple says this Apple account gets
  one. Someone who used the trial on the website can still get Apple's.
- **Apple's grace period stays off** in App Store Connect. Days it names are ignored.
- **Cancelling, refunds and withdrawing are Apple's.** "Manage subscription" opens
  Apple's page. Deleting the account can't cancel it, and the delete screens on both
  the phone and the website say so.
- **An app older than the library** gets the code over the air without the native
  half, and asks for an update instead of offering a button.
- **The library stays on version 11.** Version 12 needs Swift Package Manager, and
  this app installs its iOS code with CocoaPods.
- **Android leaves the library out** (`apps/mobile/react-native.config.js`), so the
  Play build has no billing permission.
- **A trial bought through Apple has to be cancelled at least 24 hours before it
  ends** ([Apple](https://support.apple.com/en-us/118428)), so the iPhone's subscribe
  screen and the thank-you say that. Stripe has no such limit.
- **App Review buys in Apple's sandbox**
  ([Apple](https://developer.apple.com/library/archive/technotes/tn2413/_index.html))
  **against the live server.** The rules for that, in live mode:
  - A running Apple sandbox purchase opens the account that made it, always, not only
    during a review: every update is reviewed, and a forgotten switch is a rejection.
  - At most 10 accounts are open through test purchases at once, those that bought or renewed
    last. A new reviewer always gets in, and TestFlight can't become a free version. The
    morning health email says how many accounts have one, and warns above 2.
  - Apart from reviewers, only development builds and TestFlight
    [use the sandbox](https://developer.apple.com/documentation/storekit/testing-in-app-purchases-with-sandbox),
    never the App Store app. A TestFlight subscription
    [stops within a week](https://developer.apple.com/help/app-store-connect/test-a-beta-version/subscription-renewal-rate-in-testflight),
    but a tester can buy again. So people invited to TestFlight can use the app free,
    and there must never be a public TestFlight link that uses the live server.
  - RevenueCat's [sandbox setting](https://www.revenuecat.com/docs/projects/sandbox-access)
    stays on "Anybody". Until the app's first real sale it then also takes purchases
    from an Xcode configuration file. That is accepted for the launch: they fall under the
    limit of 10 and show in the daily count. Never send `X-Is-Sandbox` from the live server.
  - Stripe's test mode opens nothing.
  - A real purchase is never ended, replaced or outranked by a sandbox one.
    RevenueCat's v1 answer has one entry per product, so a real and a sandbox purchase
    of the same one can hide each other. They are kept in separate rows, and one
    that is hidden runs to its own end date.
  - A sandbox trial doesn't use up the account's free trial, and a sandbox row never
    counts as paying (`usage.ts` leaves it out already).
  - None of it counts while `REVENUECAT_IOS_PUBLIC_KEY` is unset. The live webhook in
    RevenueCat has to send sandbox events too.
  - Before submitting, buy once from TestFlight on the live server with a new account:
    it has to open, have a row with `sandbox` set, and close by itself.
- **Before anyone can buy:** both subscriptions have to be set to the United States only in App
  Store Connect, because nothing here limits the country. The Paid Apps agreement has to be active, Apple's
  In-App Purchase key uploaded to RevenueCat (without it no purchase is recorded),
  both subscriptions made in App Store Connect, the transfer setting above decided,
  and the privacy page has to say that RevenueCat gets the account id when the
  iPhone's subscribe screen opens. In the sandbox, also try: account A subscribes,
  it renews with the app closed, A signs out, and B opens the subscribe screen. A
  must keep it. And: delete an account while Apple's subscription runs, sign up
  again and restore, once straight away and once after the app was in the
  background. If RevenueCat refuses that (error 7), the server has to free the
  purchase when it deletes the account.

## Free, Pass and Pro

Built, switched off, and can't be switched on for the live site yet:
`ACCESS_POLICY=enforce` counts only with `BILLING_MODE=test`, which refuses a
`showbook_prod` database (`accessPolicyOn` in `billing/mode.ts`). While it is
off, nothing below reads the database and every account keeps the access it has.

With it on, nothing in the logbook is locked. `subscription.status` answers
null, because the apps lock themselves on it, and `pass.status` carries the
plan, the free pass and the subscription instead. Settings then links to the Pro
screen (`ProPaywall.tsx`, one on web and one on the phone), which offers the
free pass and the subscription and can always be left. Previewing the pass
(`ShowPass.tsx`) and reviewing a price are steps of their own, so nothing is used
or bought from the offer itself. Off, `pass.status` is
null and the screen can't be reached. Its list of benefits is in
`packages/shared/src/plans.ts`: add one only once it works for everybody, on
both. What costs money or draws on a shared key is checked where it is spent:

- **`planCovers` (`access-policy.ts`)** runs at the start of `chargePaidCall`,
  `reserveLlmSpend`, `takeTicketmasterCall`, `takeSetlistFmCall` and
  `takeFestivalFill`, before any meter is touched. Pro covers everything inside
  the daily limits. A pass covers work for its show or that show's venue, which
  the caller names with `runForTarget`; a call that names nothing isn't covered.
  Free and the demo cover nothing. Name the target from a row read as the user's
  own or from the input the work really uses, never from a spare field.
- **It is read at every call.** A job queued while somebody had Pro runs as that
  user and stops at its first call once they don't.
- **Nightly jobs have no user.** They narrow their own rows with `paidWork`.
  Discover's nightly ingest isn't narrowed: one call serves everybody who
  follows a place.
- **A refusal is a `PlanRequiredError`,** a kind of daily-limit error, so every
  path that already carries on without the lookup does so here too. Clients can
  tell them apart by `data.planRequired`.

**Follows.** Free Logbook keeps everything somebody follows, but 3 artists and
1 venue count (`active-follows.ts`): those are in Discover's followed feeds. Until
somebody chooses, the newest count, and Pro brings all of them back. One more asks
which gives way (`data.followLimit`, then `replacing`), and the one set aside stays
followed. Both apps ask that wherever a follow is refused.
`/preferences/subscription/follows` (web) and `/active-follows` (phone) let
somebody choose which count after losing Pro.

**Recovery.** `pass.status` lists each store's subscription (`stores`), so somebody
paying Apple and Stripe at once sees both and where to change each. A failed
renewal stops Pro at once and isn't offered a second subscription. Coming back from
Stripe, `completeCheckout` answers `not_paid` for a payment that didn't go through,
and a purchase nobody has confirmed yet stays on "Confirming purchase", which checks
again and never sells. Restoring on the web only looks at this account again: it
can't move a purchase from another one. The words for all of it are `PLAN_WORDS` in
`plans.ts`, shared by the web and the phone.

**The pass** (`show-pass.ts`) is one row per account, so it can be used once
however many phones ask at the same moment. It ends by the venue's clock: at the
published start or the end of that day without a ticket, at noon the day after
with one (or the show's known end, if later). It reads five forwarded emails and one
flyer, counted before any AI reads them. The same email delivered or forwarded again
isn't counted again: it is recognised by what it says (`inboundContentKey`). A confirmed cancellation gives it back once; the same notice
arriving again does nothing. Editing the show's date doesn't move it.

Two saved tickets for the same title, day, place and seat with no start time
can't be told apart, and picking the wrong one would spend the only pass. So
`claimPass` refuses both (`reason: 'lookalike'`) until one has a start time, and
the apps send people to the ticket to type the time printed on it
(`pass.ticket`, `pass.confirmStart`). That time is the person's own word: it
tells the two apart and never ends the pass early, which only a published start
does. A time the venue published or an
import brought can't be changed this way. A typed one is marked
(`startTimeTyped`), can be corrected, and gives way to a later ticket's own.

**One pass a person** (`used-passes.ts`). Deleting an account whose pass is used
leaves hashes of its email and sign-ins in `used_trials`, made with a key of their
own. A new account with the same email or sign-in isn't offered a pass and is
refused one (`reason: 'earlier_account'`). A pass that was given back isn't used.
Keeping the hashes never stops a deletion (`show_pass.keep_failed`). `/privacy` and
`/account-deletion` say so while the policy is on.

**After the pass ends,** `enrichment/setlist-retry` finishes looking for that show's
setlist (`paidWork().endedPass`), then stops: after the second look in all, or one
more if it had that many. A ticketed pass ends at noon, often before the first look,
so the night it was used for isn't left without one. Nothing else runs for it.

**Predictions** cost nothing to read, so they aren't refused where money is spent.
`planIncludesShow` decides instead: the predicted setlist and its playlist need Pro,
or the pass on that show. Anyone else gets `needs_pro` and one sentence about it.

## Per-user rate limits

Implemented via `enforceRateLimit(key, { max, windowMs })` from
`packages/api/src/rate-limit.ts`. Hitting the limit raises a tRPC
`TOO_MANY_REQUESTS` (HTTP 429).

### Every request

| Limit | Default | Env override | Source |
|-------|---------|--------------|--------|
| Protected tRPC calls per user, all procedures together | 15,000 / 10 min | `SHOWBOOK_REQUESTS_PER_TEN_MINUTES` | `packages/api/src/trpc.ts` (`enforceAuth`). Checked before the user lookup, so a refused call costs no query. The window is long because the mobile offline sync sends a few thousand calls in one burst (about 4 per show and venue, 3 per artist). |

### Per-minute (cheap searches)

| Procedure / route | Limit | Source |
|-------------------|-------|--------|
| `discover.nearbyFeed`, `discover.mapFeed` | 30 / min each (the heaviest reads: up to 4 MB for a dense metro) | `packages/api/src/routers/discover.ts` |
| `venues.search` | 60 / min | `packages/api/src/routers/venues.ts` |
| `performers.search` | 60 / min | `packages/api/src/routers/performers.ts` |
| `performers.searchExternal` | 30 / min | `packages/api/src/routers/performers.ts` |
| `enrichment.searchTM` | 60 / min | `packages/api/src/routers/enrichment.ts` |
| `enrichment.fetchTMEventByUrl` | 60 / min | same |
| `enrichment.fetchSetlist` | 30 / min | same |
| `enrichment.searchPlaces` | 30 / min (burst guard; the daily bound is the Places sub-cap) | same |
| `enrichment.placeDetails` | 30 / min (same) | same |
| `enrichment.geocodeVenue` | 10 / min (same) | same |
| `appleMusic.createPlaylist` | 10 / min | `packages/api/src/routers/apple-music.ts` |
| `appleMusic.setlistInLibrary`, `followArtist` | 30 / min each | same |
| `appleMusic.saveSong`, `skipArtist` | 60 / min each | same |
| `appleMusic.artistsToFollow` | 20 / min | same |
| `appleMusic.listArtists` | 5 / min. Asks Ticketmaster about at most 40 artists per call and 60 per user per day (in memory), so the picker leaves half of the user's Ticketmaster share | same, `packages/api/src/apple-music-library.ts` |
| `appleMusic.importArtists` | 3 / min | `packages/api/src/routers/apple-music.ts` |
| `startMobileConnect`, `finishMobileConnect` (Spotify and Apple Music together) | 10 / min each | same, `packages/api/src/routers/spotify.ts` |
| `/api/apple-music/session`, `/api/apple-music/connect` | 20 / min per user, together; bodies over 16 KB get a 413 | `apps/web/lib/apple-music-connect.ts` |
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

A single per-user count shared across every user-initiated Groq call. Each
of the entry points below takes one from the same durable `llm_daily`
counter before invoking the model. This is a count of requests; the cost of
what each request does is charged in dollars to the per-user spend meter
(see "Money" above). Exempt accounts are not counted.

| Procedure | Source |
|-----------|--------|
| `enrichment.parseChat` (chat-mode Add) | `packages/api/src/routers/enrichment.ts` |
| `enrichment.extractCast` (playbill vision) | same |
| `enrichment.extractFromPdf` | same |
| `enrichment.scanGmailForShow` | same |
| `enrichment.bulkScanGmail` | same |
| `enrichment.gmailProcessBatch` | same |
| `/api/gmail/scan` (REST) | `apps/web/app/api/gmail/scan/route.ts` |
| Forwarded email (`processInboundEmail`) | `packages/api/src/inbound-email/charge.ts`. Charged to the user who owns the address, once per Groq call (a message whose body gives nothing and whose PDF is then read costs two). A message that arrives after the user's call quota or daily dollar cap or the app-wide Groq limit is spent, or while the spend meter is unavailable, is bounced with a reason and not recorded, so it can be forwarded again the next day. A Groq outage is answered with a 503, so the sending server delivers the message again; until then it is listed as waiting, and counts once however often it comes. |

| Limit | Env override |
|-------|--------------|
| 50 / day | `SHOWBOOK_LLM_CALLS_PER_DAY` |

---

## Per-call size caps

These bound the cost of a single request, independent of how often the user
calls.

| Cap | Default | Env override | Source |
|-----|---------|--------------|--------|
| `/api/trpc` body | 20 MiB signed in, 64 KiB signed out; read as a stream and stopped at the cap (413 signed in, 401 signed out) | hard-coded | `apps/web/lib/trpc-request-limits.ts` |
| Calls in one batched `/api/trpc` request | 50 (the clients split at 20) | hard-coded | same, and `TRPC_CLIENT_BATCH_SIZE` in `packages/shared/src/trpc-batching.ts` |
| Shows per user / lineup entries per show | 5,000 / 300 | hard-coded `InputMaxCount` | `packages/shared/src/input-limits.ts`, `packages/api/src/routers/shows.ts` |
| `sourceRefs` on a show | 8 KiB as JSON | hard-coded | `packages/api/src/routers/shows.ts` |
| Next image cache on disk (`/_next/image` is open to anyone) | 512 MiB | hard-coded `images.maximumDiskCacheSize` | `apps/web/next.config.ts` |
| Gmail messages collected per `/api/gmail/scan` | 300 | hard-coded `MAX_MESSAGES_PER_SCAN` | `apps/web/app/api/gmail/scan/route.ts` |
| Gmail messages collected per `bulkScanGmail` / `gmailCollectMessages` | 200 | `SHOWBOOK_BULK_SCAN_MESSAGE_CAP` | `packages/api/src/llm-quota.ts` |
| `gmailProcessBatch` `messageIds[]` length | 50 | hard-coded zod `.max(50)` | `packages/api/src/routers/enrichment.ts` |
| Email body fed to Groq | 8 000 chars | hard-coded `.slice(0, 8000)` | `packages/api/src/groq.ts` |
| PDF text fed to Groq | 8 000 chars | hard-coded | same |
| Forwarded email size | 5 MiB | `SHOWBOOK_INBOUND_EMAIL_MAX_BYTES` (app, read as a capped stream) and `MAX_BYTES` (Worker) | `packages/api/src/inbound-email/config.ts`, `infra/email-worker/wrangler.jsonc` |
| PDF attachments per forwarded email | 3 kept, 2 MiB each, only the first is read | hard-coded | `packages/api/src/inbound-email/mime.ts` |
| Groq calls per forwarded email | 2 (body, then one PDF) | hard-coded | `packages/api/src/inbound-email/process.ts` |
| MIME nesting / parts / header size | 20 / 100 / 256 KiB | hard-coded | `packages/api/src/inbound-email/mime.ts` |
| Claude runs started by alert emails | 1 per alert per hour, 10 per UTC day, at most 4 of them for UptimeRobot; 4 more for daily health emails | `COOLDOWN_MINUTES`, `MAX_RUNS_PER_DAY` (Worker) | `infra/alert-worker/wrangler.jsonc` |

---

## Media storage quotas

All defaults are env-tunable (see `packages/api/src/media-config.ts`).
Enforced server-side at the `createUploadIntent` mutation
(`packages/api/src/routers/media.ts`). The declared variant sizes, which the
upload route holds each write to, must fit inside the `storedBytes` charged
to the quota, and the check and the insert run under one lock so parallel
intents cannot pass a quota together.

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
`withLlmRetry` in `packages/api/src/llm-call.ts`, and the JSON output is validated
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
| Ticketmaster: per-user daily share of the key. The key allows 5,000 calls a day (`SHOWBOOK_TM_DAILY_QUOTA`); 2,000 are held back for the nightly crons (`SHOWBOOK_TM_CRON_RESERVE`), the rest is a pool for all users together, and one user may take at most 120 of it (`SHOWBOOK_TM_CALLS_PER_USER_PER_DAY`; without it, a deployment small enough for an even split to be larger uses the even split). Not an even split at 100 accounts: that would be 30 calls each, fewer than one festival poster can need (50). Counted in the client, so every call made on a user's behalf draws on it: search, event-by-URL, upcoming shows, the image proxies, and the ingest jobs a follow or a Discover refresh queues. Past the share the call fails as a Ticketmaster 429 (`TmDailyShareError`), so paths that already degrade on a rate limit degrade the same way; where a procedure surfaces it, the client shows the daily-limit state. System jobs and exempt accounts are not limited here. | `packages/api/src/spend.ts` (`takeTicketmasterCall`), `packages/api/src/ticketmaster.ts` |
| setlist.fm: daily share of the key. The key allows 1,440 calls a day (`SHOWBOOK_SETLISTFM_DAILY_QUOTA`); 700 are held back for the crons (`SHOWBOOK_SETLISTFM_CRON_RESERVE`), the rest is a pool for all users together, and one user may take at most 150 of it (`SHOWBOOK_SETLISTFM_CALLS_PER_USER_PER_DAY`). Not an even split: that would be about 7 calls each, less than one setlist.fm import can need. Counted in the client. Past the share the call fails as a setlist.fm 429 (`SetlistFmDailyShareError`) without opening the process-wide cooldown, so other users and the crons carry on. Festival pages queue setlist fills on the viewer's share: at most 10 a view and 20 per user per day (`takeFestivalFill`, counted when queued), none once the share is used up, and none for a festival that is over. System jobs and exempt accounts are not limited here. | `packages/api/src/spend.ts` (`takeSetlistFmCall`), `packages/api/src/setlistfm.ts` |
| Groq email-extraction: up to 3 retries with `Retry-After` honoured | `packages/api/src/groq.ts` (`extractShowFromEmail`) |

### How close we are to each provider's limit

`packages/api/src/limit-usage.ts` logs how much of each account-wide limit is
used, with one warning per period at 80%. It reports only: the refusing is
done in `spend.ts`.

| Limit | Default (override) | Where the count comes from |
|-------|--------------------|----------------------------|
| Groq requests per day, per model | what Groq reports | `x-ratelimit-*` headers on every Groq response. Covers every app on the Groq organization. |
| Groq spend per day | $1 (`GROQ_DAILY_USD_LIMIT`) | This app's metered Groq cost, against [its own limit](#groq-limit-for-the-whole-app). |
| Google Places spend per day | $3 (`GOOGLE_PLACES_DAILY_USD_LIMIT`) | This app's Places calls at list price, against [its own limit](#google-places-limit-for-the-whole-app). |
| Groq spend per month | $50 (`GROQ_MONTHLY_USD_LIMIT`) | This app's metered Groq cost. A call with no known cost counts at its worst case. |
| Resend emails per day and month | 100 (`RESEND_DAILY_EMAIL_LIMIT`), 3,000 (`RESEND_MONTHLY_EMAIL_LIMIT`) | One per recipient on digests and health emails Resend accepted. Release emails sent from GitHub Actions are not counted. |
| Ticketmaster requests per day | 5,000 (`SHOWBOOK_TM_DAILY_QUOTA`) | Every request sent, retries included, by users and by the nightly jobs together. |
| setlist.fm requests per day | 1,440 (`SHOWBOOK_SETLISTFM_DAILY_QUOTA`) | Every request sent, retries included. |

Days and months are UTC. The provider may reset at another hour, so treat the
percentage as close rather than exact. Groq's request allowance appears to
refill through the day, so that line is the level at that moment, not a total.

Only the Groq request count sees other apps on the same account. The rest are
this app's share: if two apps share a Groq or Resend account, neither warns
until its own use passes 80%, even when the two together already have. Add the
apps' `limit.usage` lines up in Axiom to see the real total.

---

## Admin-only mutations

Mutations under `packages/api/src/routers/admin.ts` use `adminProcedure`
(see "Auth and session gates" above) and additionally enforce a per-admin
rate limit of 4 calls per hour each as defense-in-depth, since both touch
shared upstream API budgets:

| Procedure | Effect | Upstream APIs |
|-----------|--------|---------------|
| `admin.backfillVenueCoordinates` | Geocodes every venue with a known city but missing lat/lng/stateRegion. | Google Places (charged to the admin's meter), Nominatim |
| `admin.backfillVenueTicketmaster` | Looks up a Ticketmaster venue id for every venue without one. | Ticketmaster Discovery |

Three more admin procedures manage accounts. They touch no upstream API and
have no hourly limit:

| Procedure | Effect |
|-----------|--------|
| `admin.listUsers` | Every account with its approved state, its Gmail and Spotify switches, today's spend against the cap, and the feature counts against their limits. |
| `admin.setUserApproved` | Approve or un-approve an account. Refuses the admin's own account. |
| `admin.setUserFeature` | Turn the Gmail or Spotify switch on or off for an account. Refuses to go past the feature's limit. |

Triggered from the in-app `/admin` page, which `notFound()`s for
non-admins (server-side check via `admin.amIAdmin`), and from the admin
section of the mobile app.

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

- `packages/api/src/__tests__/cost-cap-procedures.test.ts` — the proof that a user cannot cost more than $0.50 a day. Drives the real tRPC procedures with only Google and Groq stubbed, in random mixes, and adds up the bill from what reached the stubs. Also the exempt list.
- `packages/api/src/__tests__/spend.test.ts` — the meter itself: price table, sub-caps, 2,000 concurrent charges stopping at the cap, in-flight LLM reservations, the system allowance, the app-wide Groq and Places limits, the backstop, the Ticketmaster share.
- `packages/api/src/__tests__/spend.integration.test.ts` — the same cap against real Postgres, under concurrency.
- `packages/api/src/__tests__/spend.test.ts` ("the meter fails closed") — a counter store that throws on every operation: 100 reservations and every Places SKU are refused for a capped user and for the system, an exempt account is stopped too, and a store that recovers is used again.
- `packages/api/src/__tests__/budget.test.ts` ("with the counter store down") — the call quotas and the Ticketmaster and setlist.fm shares still refuse at their caps when Postgres is unreachable.
- `apps/web/lib/__tests__/trpc-request-limits.test.ts` — the tRPC body caps, including that reading stops at the cap.
- `packages/api/src/__tests__/media.integration.test.ts` — variants larger than the charged size, and parallel intents against one quota.
- `packages/api/src/__tests__/llm-call-metering.test.ts` — what `withLlmRetry` charges for a 4xx, a timeout, a completion with no usage, and a retried 5xx.
- `scripts/check-migration-journal.test.mjs` — the migration journal order check that CI and `pnpm verify` run.
- `packages/api/src/__tests__/google-places.test.ts`, `geocode.test.ts`, `venue-places.test.ts` — the pinned details field mask, session tokens, refusal before any request is sent, fallback to Nominatim, and when a stored venue may be looked up again.
- `packages/api/src/__tests__/cost-plumbing.test.ts` — the cost actor, the daily-limit error shape, and the tRPC middleware that sets one and surfaces the other.
- `apps/web/lib/__tests__/admission.test.ts` — the admission gate, including the refusal of an un-approved account.
- `packages/api/src/__tests__/user-access.test.ts` and `user-access.integration.test.ts` — approval and the Gmail and Spotify switches: every gated procedure refuses without the switch, an un-approved account is refused on its next request, a switch cannot be turned on past its limit, the admin procedures refuse non-admins, and the spend report reads a closed day's counters and lists who hit the cap.
- `packages/jobs/src/__tests__/health-check-spend.test.ts`, `packages/emails/src/__tests__/HealthSummary.test.tsx` — the spend section of the morning health email.
- `packages/api/src/__tests__/llm-quota.test.ts` — defaults, env overrides, throw shape, per-user separation for `enforceLLMQuota` and `enforceBulkScanRateLimit`.
- `packages/api/src/__tests__/enrichment-router-quotas.test.ts` — every rate-limited tRPC procedure on the enrichment router, asserting `TOO_MANY_REQUESTS` once the bucket is exhausted, plus the zod `messageIds.max(50)` cap on `gmailProcessBatch`.
- `packages/api/src/__tests__/inbound-email.test.ts`, `inbound-extract.test.ts`, `email-forwarding.integration.test.ts`, `inbound-email-worker.test.ts` and `apps/web/lib/__tests__/inbound-email.test.ts` — the inbound-email signature (including the Worker's signer against the endpoint's verifier), headers checked before the body is read, the size cap, the daily message cap (also against a burst), the LLM-budget bounce, the retry on a Groq outage, dedup, importing a ticket once under concurrent calls, and address rotation.
- `packages/api/src/__tests__/axiom-alert-worker.test.ts` — which emails may start a Claude run (Cloudflare's DMARC result, sender, about our own accounts or sites, triggered only), the per-alert cooldown, the daily limit, and retries.
- `apps/web/lib/__tests__/auth-allowlist.test.ts` — sign-in allowlist matching (open mode, exact email, domain match, case-insensitivity).

Run the whole unit suite with `pnpm test:unit`; for just the new
quota tests, `pnpm --filter @showbook/api exec node --import tsx --test src/__tests__/llm-quota.test.ts`.
