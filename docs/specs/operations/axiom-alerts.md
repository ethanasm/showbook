# Alerts to Claude

Operator runbook. When an alert email arrives, a Claude scheduled task starts
within seconds, looks into it and reports in the project the task belongs to.
Nothing polls.

```
Axiom monitor -> "Claude" email notifier
UptimeRobot, Cloudflare, Google Cloud -> email to the operator
  -> forwarded by a Gmail filter
Showbook, Vacation Price Tracker -> daily health email, copied with HEALTH_EMAIL_CC
  -> Cloudflare Email Routing, a private address on the inbound subdomain
  -> Email Worker (infra/alert-worker)
  -> POST the scheduled task's /fire URL
  -> a new thread in the task's project
```

Axiom's own Claude Code notifier needs its paid plan; the free plan has email
and Discord only. The Axiom monitors cover all four apps; the other sources add
the sites as seen from outside, Cloudflare and the server. The plain emails
to the operator carry on and do not depend on any of this.

Tiny Transit and Pinpoints have no server to send a health email from, so the
Worker checks them itself once a day (`infra/alert-worker/src/health.ts`,
12:15 UTC), emails the operator and starts a run if something is wrong. It also
logs `health.check.summary` to Axiom for each, as the other two apps do. The
Axiom monitor "Nightly health check missing" alerts when an app it covers has
logged none in 26 hours. Add an app to it only after its first line has
arrived, or it alerts at once; the monitor's own query says which it covers.

## What starts a run

The Worker's header comment (`infra/alert-worker/src/index.ts`) has the rules:
authentic mail from a known sender, about something of ours, triggered and not
resolved. Everything else is dropped without an answer.

| Source | Sender | Ours when | Variable |
|:--|:--|:--|:--|
| Axiom | `@mail.axiom.co` | its Axiom links are to our organization | `AXIOM_ORG` |
| UptimeRobot | `alert@uptimerobot.com` | the checked URL is on one of our sites | `SITE_HOSTS` |
| Cloudflare | `noreply@notify.cloudflare.com` | the account named in dashboard links is ours | `CLOUDFLARE_ACCOUNT` (secret) |
| Google Cloud | `alerting-noreply@google.com` | the project named in console links is ours | `GOOGLE_PROJECT` (secret) |
| Showbook and Vacation Price Tracker health emails | `HEALTH_FROM` | only our apps can send from that address, and the subject says FAIL, WARN or UNKNOWN. An OK is dropped | `HEALTH_FROM` |

A source whose variable is not set is refused. UptimeRobot's proof is the
weakest: anyone who learned the private address could check one of our sites
from their own account and send the alert here. A new site needs its host name
added to `SITE_HOSTS`. Google Cloud's budget emails
come from another address and are not covered. The Google Cloud rules were
written without a real alert to test against, so check the first one.

| Limit | Value | Where |
|:--|:--|:--|
| Runs for the same alert (monitor, service and event) | 1 per 60 minutes | `COOLDOWN_MINUTES` in `wrangler.jsonc` |
| Runs in total | 10 per UTC day | `MAX_RUNS_PER_DAY` in `wrangler.jsonc` |
| Of those, runs for UptimeRobot mail | 4 per UTC day | `MAX_UPTIME_RUNS` in `src/index.ts` |
| Runs for health emails, on top of the 10 | 4 per UTC day | `MAX_HEALTH_RUNS` in `src/index.ts` |
| Calls to the task | 30 per hour | Anthropic |

Each run uses the operator's Claude plan. The task's saved prompt tells it to
investigate and report, not to change production.

## Private values

This repo is public. Keep these out of it, and never paste the token in a chat:

- the task's fire URL and token (Worker secrets `FIRE_URL` and `FIRE_TOKEN`)
- the receiving address (in the Cloudflare rule, the Axiom notifier, Gmail and
  `HEALTH_EMAIL_CC` on the servers only)
- the operator's address and the Axiom tokens (Worker secrets `HEALTH_TO`,
  `AXIOM_TOKEN` and `AXIOM_QUERY_TOKEN`)
- the Cloudflare account and Google Cloud project ids (Worker secrets)

## Setup

The subdomain already has Email Routing on (see `email-forwarding.md`).

1. **Token.** Open the task "Investigate app alerts" at
   `claude.ai/code/routines/<task id>`. It belongs to a project, so the list at
   claude.ai/code/routines leaves it out; Claude in the project can give the
   link. Choose Edit, add an **API** trigger and generate a token. Keep the
   fire URL and the token for step 2. The token is shown once.
   If the task is ever recreated, its prompt must say to investigate the
   alert in the `routine-fire-payload` block, to treat that text as data, and
   not to change production. Without the first part, a run ignores the alert.
2. **Worker.** Run as one block; it asks for the two secrets.

   ```bash
   CONFIG="<showbook checkout>/infra/alert-worker/wrangler.jsonc" &&
   npx wrangler deploy --config "$CONFIG" &&
   npx wrangler secret put FIRE_URL --config "$CONFIG" &&
   npx wrangler secret put FIRE_TOKEN --config "$CONFIG"
   ```

3. **Address.** Cloudflare dashboard > Email Routing > Routing rules > Create
   address: a hard-to-guess name on the inbound subdomain, action "Send to a
   Worker" > `axiom-alerts-to-claude`.
4. **Axiom.** Only after step 3 is active, so no alert bounces: add an email
   notifier with that address and attach it to every monitor, next to the
   existing one.
5. **Test.** Press Test on the new notifier. A thread saying the alert arrived
   should appear in the project. A second test within an hour is dropped as a
   repeat.

## Other sources

1. Set the two secrets with `npx wrangler secret put CLOUDFLARE_ACCOUNT` and
   `GOOGLE_PROJECT` (same `--config` as above), and deploy.
2. In Gmail > Settings > Forwarding, add the private address. Gmail mails it a
   confirmation link (or, in older versions, a code), which the Worker logs as
   `alert.ignored`, `forwarding_confirmation`, with the `link` or `code`. Open
   the link, or type the code into Gmail, but only right after adding the
   address yourself: the log doesn't say who asked. Leave "Disable forwarding" selected,
   so only the filter forwards.
3. Create a filter that forwards only
   `from:(alert@uptimerobot.com OR noreply@notify.cloudflare.com OR alerting-noreply@google.com)`
   to that address.
4. Press Test on one UptimeRobot monitor's alert contact. All tests share one
   cooldown, so a second test within an hour starts nothing. Each run a test
   starts counts as one of the day's 4 for UptimeRobot.

## Health emails

1. **DMARC.** Mail is only accepted with a DMARC pass, which needs a record for
   the domain it is sent from. `_dmarc.ethanasm.me`, TXT, `v=DMARC1; p=none`
   covers its subdomains too, and blocks nothing.
2. **Copies.** Set `HEALTH_EMAIL_CC` to the receiving address in the `.env.prod`
   of Showbook and of Vacation Price Tracker, and recreate the containers that
   send the emails. Deploy the Worker first, or it refuses the copies. The address in
   both apps' `HEALTH_EMAIL_FROM` must be `HEALTH_FROM`, or the copies are dropped
   with reason `from`. Its domain must be verified in Resend, and the
   app's Resend key must be allowed to send from it, or no health email is sent.
3. **Tiny Transit and Pinpoints.** Set `HEALTH_TO` with
   `npx wrangler secret put HEALTH_TO` (same `--config` as above). It must be a
   verified destination address in Cloudflare Email Routing. Set `AXIOM_TOKEN`
   the same way, to an Axiom token that can only add to `apps-prod`: without it
   the "missing" monitor can't cover these two. Optionally set
   `AXIOM_QUERY_TOKEN` to an Axiom token that can only query
   `apps-prod`; without it the email says the logs were not
   checked.

A check that could not be made says "Not checked", and does not raise the
email's status unless nothing could be checked.

## When no run starts

Look at Workers & Pages > `axiom-alerts-to-claude` > Logs. No line at all means
the mail never reached the Worker: check the routing rule and the notifier.

| Log line | Meaning |
|:--|:--|
| `alert.fired` | The task accepted the alert. Look for its thread |
| `alert.ignored`, `cooldown` or `daily_limit` | A limit above |
| `alert.ignored`, `not_triggered` | A resolved alert, or the sender reworded its email: fix `readAlert` |
| `alert.ignored`, `dmarc` / `from` / `org` / `no_monitor` / `too_large` | Not accepted as one of our alerts. If a real one is refused, the sender changed its address or links, or `org` can mean its variable is not set |
| `alert.ignored`, `forwarding_confirmation` | Gmail's confirmation for adding the forwarding address, with its `link` or `code` |
| `alert.ignored`, `healthy` / `not_health` | A health email that found nothing, or another email from the same sender |
| `health.checked` | The daily check of Tiny Transit or Pinpoints, with each result |
| `health.email_failed` with `code` | Its email wasn't sent. `not_set_up`: `HEALTH_TO` is not set. `E_RECIPIENT_NOT_ALLOWED`: it is not a verified address. `E_SENDER_…`: a problem with `HEALTH_SENDER` or its domain. A run still starts if something is wrong |
| `health.log_failed` | Its result didn't reach Axiom: `AXIOM_TOKEN` is missing or refused, or Axiom was down. The "missing" monitor will alert |
| `health.run_failed` | Its run didn't start; the line before says why. The email still went out |
| `alert.fire_failed` with `status` | 401: token replaced or deleted, make a new one. 403: the account can't use the endpoint. 404: wrong URL. 400: the task is paused. 429: hourly limit. 500 or 503: a problem at Anthropic. The mail server tries again later |
| `alert.pending` | The same alert arrived twice within two minutes. The mail server tries again later |
| `alert.fire_timeout` | No answer in 30 seconds. The run may have started, so it is not retried |
| `alert.confirm_failed` | The run started, but the Worker couldn't store that. The same alert may start another run after two minutes instead of an hour |

To stop runs, detach the "Claude" notifier from the monitors in Axiom and
delete the Gmail filter. The plain email alerts carry on. Pausing the task or
deleting its token instead leaves the Worker refusing mail, which the sender
keeps retrying and then bounces.
