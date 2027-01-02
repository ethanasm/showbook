# Running your own Showbook

How to put Showbook on a server, and every setting it reads. What runs on its
own once it's up is in [Scheduled jobs](specs/operations.md#scheduled-jobs-cron). To try it on your own machine first, see
[development.md](development.md). Backups, deploys and querying the live
database are in the [operator runbook](specs/operations.md).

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
[`docs/specs/operations.md`](specs/operations.md).

## Environment variables

See [`apps/web/.env.example`](../apps/web/.env.example) for the full template with
defaults and inline notes. The groups are below.

### Auth

`NEXTAUTH_URL`, `AUTH_SECRET`, `TOKEN_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`; the prod server refuses to start without them. The mobile app also needs `GOOGLE_OAUTH_MOBILE_AUDIENCES`. Self-hosters should also set `AUTH_ALLOWED_EMAILS` and/or `AUTH_ALLOWED_DOMAINS` (comma-separated) to gate sign-in. Both unset = open sign-up, up to `SHOWBOOK_MAX_USERS` accounts (default 100; existing accounts always pass). Optionally set `ADMIN_EMAILS` (comma-separated) to grant access to the in-app Admin tab; closed by default. Sign in with Apple appears once `APPLE_TEAM_ID`, `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY` (the `.p8` file as one base64 line) are set, with `APPLE_WEB_CLIENT_ID` / `APPLE_APP_CLIENT_ID` for the Services ID and bundle id; the Services ID's return URL is `<NEXTAUTH_URL>/api/auth/callback/apple`. Google and Apple sign-ins with the same verified address share one account, except that a first Google sign-in joins an existing account only for a Gmail or Google Workspace address; for any other, the person is asked to sign in the way they did before. `SHOWBOOK_DEMO_ENABLED=1` (off by default) adds "Try the demo" to the home page and the sign-in screen: one shared, read-only account anyone can open, allowlist or not ([details](GUARDRAILS.md#demo-account)).

### Data sources

`TICKETMASTER_API_KEY`, `SETLISTFM_API_KEY`, `GROQ_API_KEY`, `GOOGLE_PLACES_API_KEY`. Google Places and Groq are the two paid APIs; every call to either is charged at list price to the calling user's daily meter (see [Cost cap](#cost-cap-per-user-per-day)). Places details calls request Essentials fields only ($5 / 1,000) and the nightly photo refresh uses the free IDs-only SKU — see the field-mask cost contract in `packages/api/src/google-places.ts` before adding callers. Set a per-day quota on each Places method in the Google Cloud console as the outside hard stop; recommended numbers are in [`docs/GUARDRAILS.md`](GUARDRAILS.md).

### Apple Music (optional)

`APPLE_MUSIC_TEAM_ID`, `APPLE_MUSIC_KEY_ID` and `APPLE_MUSIC_PRIVATE_KEY` (the `.p8` file as one base64 line: `base64 -w0 AuthKey_XXXX.p8`). Create a Media ID and a key with Media Services enabled in the Apple developer account; no App ID change is needed. All three set → every account can connect Apple Music; any unset or malformed → it is hidden everywhere and the boot log says what is wrong. The API is free. Each user connects their own account and needs an Apple Music subscription.

### Weather (optional)

`WEATHERKIT_SERVICE_ID`, `WEATHERKIT_KEY_ID` and `WEATHERKIT_PRIVATE_KEY` (the `.p8` file as one base64 line), with `APPLE_TEAM_ID`. Create a Services ID and a key with WeatherKit enabled in the Apple developer account. Any unset → no forecast anywhere. The forecast shows on the day of a show (a festival's first day) at a venue an admin has marked as outdoors (venue page → edit location), with Apple's credit. One answer serves everybody at a place for an hour, and at most 2,000 are asked for a day; Apple includes 500,000 a month with a developer account. Only the venue's rounded position is sent.

### Media (Cloudflare R2)

`R2_*` plus `MEDIA_*` quotas/limits

### Email (Resend)

`RESEND_API_KEY`, `EMAIL_FROM` (unset → digest job logs and skips delivery), `EMAIL_PHYSICAL_ADDRESS` (the postal address in the digest footer, seen by every recipient: a PO box or business address, never a home one; unset shows a placeholder). In production the digest refuses to send while `EMAIL_FROM` is unset or an `example.com` address

### iPhone notifications (optional)

`APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY` (the `.p8` file's text, line breaks as `\n`): Apple's push key. Unset → no phone is registered and nothing is sent. Set them only once people have app version 0.13.0 or newer, or the site offers reminders that no phone can receive. [How it works](specs/push-notifications.md)

`SHOW_ALERTS=on` shows ticket sales on watched shows and the Show alerts settings, on the website and in the app, finds news about followed artists and venues, and sends the daily email at 8 AM by each reader's clock, in its new look and led by that news. It also shows on a venue's page where its shows come from and lets people note its official page, and gives a show saved without a date one. Still being built. Off unless set

### Venue listings (optional)

In production a nightly job reads the venue websites listed in `packages/scrapers/src/listings/sources.ts`. `VENUE_LISTINGS=off` stops it.

`VENUE_SHOWS=on` puts those shows in Discover, where saving one asks which performance. Set `SHOW_ALERTS=on` with it: without that, a show on another stage is still placed at the company that presents it, on the map too. Off unless set. The setting takes effect at the nightly run (06:35 ET), not at once. To undo it, take `VENUE_SHOWS` away and let one nightly run remove the shows from Discover before you set `VENUE_LISTINGS=off`, because the same job does both. Shows people already saved stay theirs

`VENUE_PILOT` names the pilot websites to read as well, separated by commas: `sf-playhouse`, `the-independent`. Unset, neither is asked anything. Taking one out removes its shows from Discover at the next nightly run

### Ticket sale times (optional)

The Ticketmaster ingest also stores when tickets go on sale, presales included. `TICKET_SALES=off` stops it. People see those times only with `SHOW_ALERTS=on` (above)

### Logs of test copies and test accounts (optional)

`APP_STAGE` (`staging` or `qa`) marks any copy of the app that isn't the live one: its log lines say `env: test`, so they raise no alerts. Leave it unset in production. `QA_USER_IDS` (account ids, separated by commas) marks your own test accounts on the live site: every log line about them carries `qa: true`. Each image knows the commit it was built from; `/api/health/live` and `/api/health/ready` return it as `revision`

### Legal (optional)

`LEGAL_CONTACT_EMAIL`, `LEGAL_GOVERNING_LAW` set the contact address + governing law shown on the public `/privacy`, `/terms`, `/account-deletion` and `/support` pages; read per request, so a change needs only a container restart. Unset → the pages say "the operator of this site" and a generic jurisdiction rather than a made-up address

### Health-check cron (optional)

`AXIOM_QUERY_TOKEN` (Axiom Personal Access Token with Query capability on `apps-prod`; unset → axiom-backed checks report "unknown" instead of "ok"). The cron reads from the same dataset prod ships to (`AXIOM_DATASET`, default `apps-prod` — see [`docs/specs/operations/axiom-map-fields.md`](specs/operations/axiom-map-fields.md)). The morning summary email is sent to every address in `ADMIN_EMAILS` (the same allowlist that gates the in-app Admin tab); empty/unset → cron still runs and logs to Axiom but no email is sent. `HEALTH_EMAIL_CC` (optional) gets a copy: the private address that starts a Claude run when the summary found something (see [`axiom-alerts.md`](specs/operations/axiom-alerts.md)). `HEALTH_EMAIL_FROM` (optional) is the sender of this email only, on a verified Resend domain; unset → `EMAIL_FROM`. All are optional in dev — the cron no-ops the relevant pieces gracefully.

### Observability (optional)

Langfuse and Axiom keys. Langfuse records model, token usage and outcome for every Groq call; for email and PDF-ticket extraction the prompt and response content are masked before they are sent (`packages/observability/src/content-policy.ts`). `prune/nightly` deletes the records after 21 days; the privacy page promises 30.

### Email forwarding (optional)

`INBOUND_EMAIL_DOMAIN` (the domain or subdomain that receives forwarded ticket mail) and `INBOUND_EMAIL_SECRET` (32+ characters, shared with the Cloudflare Email Worker in `infra/email-worker`). Both unset → the feature is off: `/api/inbound-email` answers 404 and the settings card is hidden. `INBOUND_EMAIL_ADDRESS_MODE` (`subaddress` default, or `catchall` for an apex domain) and `INBOUND_EMAIL_MAILBOX` (default `tickets`) pick the address shape. `EMAIL_UPDATES=on` also reads presale codes, venue instructions and changes from forwarded mail. Off unless set; the guide says what to check before switching it on. Setup, including the Cloudflare Email Routing steps: [`docs/specs/operations/email-forwarding.md`](specs/operations/email-forwarding.md).

`SCHEDULE_CHANGES=on` makes saved shows follow a seller's new date, postponement or cancellation, offers refund and delivery reminders, and adds the private calendar feed at `/api/calendar/<token>.ics`. Off unless set. Taking it away hides the screens and makes every feed answer 404; dates that already moved stay moved. The privacy page already says that a calendar link can be made and who can read it. How it works: [`docs/specs/schema.md`](specs/schema.md#schedule-changes).

### Per-user guardrails (optional overrides)

`SHOWBOOK_LLM_CALLS_PER_DAY` (default 50), `SHOWBOOK_BULK_SCAN_PER_HOUR` (default 5), `SHOWBOOK_BULK_SCAN_MESSAGE_CAP` (default 200), `SHOWBOOK_INBOUND_EMAILS_PER_DAY` (default 25 forwarded emails processed per user per day), `SHOWBOOK_INBOUND_EMAIL_MAX_BYTES` (default 5 MiB per forwarded email). See [`docs/GUARDRAILS.md`](GUARDRAILS.md) for the full list.

### Cost cap (per user, per day)

One user can cost the operator at most `SHOWBOOK_USER_DAILY_BUDGET_USD` (default 0.50) per UTC day across every paid API (Google Places + Groq); past it every paid path answers "daily limit reached" until midnight UTC. The meter fails closed: if its Postgres counters cannot be read, paid calls are refused, not waved through. `SHOWBOOK_MAX_USERS` (default 100) is how many accounts the deployment admits, and `SHOWBOOK_SYSTEM_DAILY_BUDGET_USD` (default 2) is the allowance for crons. Both paid APIs also have a daily limit for the whole app, so the worst day costs $4 at the defaults. Groq's is `GROQ_DAILY_USD_LIMIT` (default 1, in dollars; must be above 0, and 0.000001 pauses AI): users, crons and exempt accounts all count toward it, and past it AI features are paused for everyone until midnight UTC. Google Places' is `GOOGLE_PLACES_DAILY_USD_LIMIT` (default 3, same rules): past it Google venue search and venue photos are paused, and venues typed by hand still save. Resend's free plan sends 100 emails a day, so move to a paid plan before getting close to 100 accounts. `SHOWBOOK_COST_EXEMPT_EMAILS` (comma-separated, unset = nobody) lists addresses that skip the daily limits, except the app's Groq and Places limits; set it to the operator's own address in the deployment env and never commit it. Places sub-caps per user per day: `SHOWBOOK_PLACES_AUTOCOMPLETE_PER_DAY` (100), `SHOWBOOK_PLACES_DETAILS_PER_DAY` (20), `SHOWBOOK_PLACES_PHOTOS_PER_DAY` (20). Ticketmaster is free but one key serves everyone: `SHOWBOOK_TM_DAILY_QUOTA` (5000) minus `SHOWBOOK_TM_CRON_RESERVE` (2000) is what all users together may take in a day, at most `SHOWBOOK_TM_CALLS_PER_USER_PER_DAY` (120, or an even split where a small deployment makes that larger) each. setlist.fm works the same way: `SHOWBOOK_SETLISTFM_DAILY_QUOTA` (1440) minus `SHOWBOOK_SETLISTFM_CRON_RESERVE` (700) is what all users together may take, at most `SHOWBOOK_SETLISTFM_CALLS_PER_USER_PER_DAY` (150) each. `SHOWBOOK_REQUESTS_PER_TEN_MINUTES` (15000) caps one user's API calls of any kind. `SHOWBOOK_LLM_DAILY_BUDGET_USD`, the old all-users LLM ceiling, is no longer read. Design and price table: [`docs/GUARDRAILS.md`](GUARDRAILS.md).

### Accounts, Gmail and Spotify access

An admin (`ADMIN_EMAILS`) manages accounts on the admin page, on web and in the mobile app: approve or un-approve an account (an un-approved account is refused on its next request and no longer counts toward `SHOWBOOK_MAX_USERS`), and switch Spotify and Gmail scan per account. The providers limit how many people an unverified app may serve. Spotify's development mode allows 5 users in total (`SHOWBOOK_SPOTIFY_MAX_USERS`, default 5), so Spotify is **off for every new account** and an admin turns it on; an account that had already connected Spotify when this shipped keeps it. Without the switch the Spotify entry points are hidden and the server refuses them. Apple Music has no such limit and is on for everyone once its key is set. Users can turn either service off for themselves in Settings. A self-hoster who is the only user turns Spotify on for their own account once, on the admin page, and adds each person under User Management in the Spotify developer dashboard. Google allows 100 users on the restricted `gmail.readonly` scope until the app passes verification (`SHOWBOOK_GMAIL_MAX_USERS`, default 100); that is the same as the default account limit, so Gmail scan is on for every new account and the switch only exists to turn it off for one. There is no slack: Google counts everyone who ever granted access. Keep `SHOWBOOK_MAX_USERS` at or under it. The admin page lists each account's spend today against the cap, and the morning health email reports the previous UTC day's total paid-API spend, the top five users and anyone who hit the cap. Details: [`docs/GUARDRAILS.md`](GUARDRAILS.md).

### Subscription (optional, off by default)

`BILLING_MODE=test` makes the whole app need a subscription that charges nothing, and is refused on the live database. `BILLING_MODE=live` charges real money, only on a `showbook_prod` database, only in the US, and only with a live Stripe key and every key and webhook secret below set (`REVENUECAT_IOS_PUBLIC_KEY` aside); otherwise it stays off and logs `subscription.mode_refused`. In test mode without more keys, subscribing changes a pretend subscription. To sell through Stripe's sandbox on the website, set `STRIPE_SECRET_KEY` (a test key, preferably a restricted `rk_test_` one; a live key keeps test mode off), `REVENUECAT_SECRET_KEY` and `REVENUECAT_STRIPE_PUBLIC_KEY`, plus `STRIPE_WEBHOOK_SECRET` for `/api/billing/webhooks/stripe` (events `customer.subscription.created`, `.updated` and `.deleted`, `invoice.paid` and `charge.refunded`, API version `2026-12-16.endive`) and `REVENUECAT_WEBHOOK_AUTH` and `REVENUECAT_WEBHOOK_SIGNING_SECRET` for `/api/billing/webhooks/revenuecat`. With all of those, `REVENUECAT_IOS_PUBLIC_KEY` (`appl_`) lets the iPhone app buy in the App Store sandbox. These seven keys aren't in `.env.example`; `pnpm paytest:init` writes a [test copy's](specs/operations/payment-test-copy.md) settings file with a slot for each. `BILLING_MONTHLY_USD` (2.99), `BILLING_YEARLY_USD` (24.99; 0 for no yearly price) and `BILLING_TRIAL_DAYS` (14; 0 for no trial) set the offer, with `_EUR` (3.49, 29.99) and `_GBP` (2.99, 24.99) for the EU and UK, and `_CZK`, `_DKK`, `_HUF`, `_PLN`, `_RON` and `_SEK` for the EU countries without the euro, VAT included; each has to match Stripe's. The website sells only in the US, the EU and the UK, by Cloudflare's country header. `BILLING_TEST_COUNTRY` (such as `DE`) shows another country's version. Withdrawal emails need `RESEND_API_KEY` and `EMAIL_FROM`, and name `LEGAL_CONTACT_EMAIL`. Accounts created before `BILLING_FREE_BEFORE` (an ISO date, unset by default) have the app free for good, and so do the addresses in `BILLING_FREE_EMAILS` (separated by commas). `BILLING_TEST_EMAILS` (separated by commas, unset by default) names your own test accounts: being listed gives them nothing free, and only their sign-ins are marked in the log. In live mode only accounts with a subscription count toward `SHOWBOOK_MAX_USERS`. `ACCESS_POLICY=enforce`, which works only with `BILLING_MODE=test`, replaces the paywall with the unfinished Free, Pass and Pro plans ([how they work](GUARDRAILS.md#free-pass-and-pro)). Details: [`docs/GUARDRAILS.md`](GUARDRAILS.md#subscription).

### Provider limits to report against (optional)

`RESEND_DAILY_EMAIL_LIMIT` (default 100), `RESEND_MONTHLY_EMAIL_LIMIT` (3000) and `GROQ_MONTHLY_USD_LIMIT` (50) tell the usage log what 100% means; set one when the account's real limit differs. They only drive the `limit.usage` log lines and the 80% warning, and never refuse a call. The setlist.fm percentage uses `SHOWBOOK_SETLISTFM_DAILY_QUOTA`, and Groq's requests per day need no setting: Groq reports them on every response.

### Other durable limits

`SHOWBOOK_ITUNES_LOOKUPS_PER_MINUTE` (default 20) is the deployment-wide iTunes guard matching Apple's per-IP limit. All the durable counters (the spend meters included) live in the `mcpbg_counters` table (auto-created; from `mcp-budget-governor`) and survive restarts — unlike the per-minute rate-limit buckets, which are in-process.

## Daily email

The daily digest is a Resend-backed email sent at 08:00 ET (by each reader's own clock with `SHOW_ALERTS=on`) to users with the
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

## Legal pages

Public legal pages ship with the web app under `apps/web/app/(public)/` — these are the URLs the app stores ask for at submission:

- `/privacy` — privacy policy (what's collected, retention, deletion)
- `/terms` — terms of service
- `/account-deletion` — data-deletion instructions (**required** by Google Play)
- `/support` — contact address and answers to common questions (the App Store support URL)

Contact address and governing law are env-driven (`LEGAL_CONTACT_EMAIL`, `LEGAL_GOVERNING_LAW`); set them in `.env.prod` (read per request; restart the web container after a change) or the pages fall back to generic wording with no address. The privacy page also names who runs this site and describes its hosting, backups and services, so edit `apps/web/app/(public)/privacy/page.tsx` before you put your own copy online.
