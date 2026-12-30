# Axiom alerts to Claude

Operator runbook. When an Axiom monitor triggers, a Claude scheduled task
starts within seconds, looks into it and reports in the Showbook project.
Nothing polls.

```
Axiom monitor -> "Claude" email notifier
  -> Cloudflare Email Routing, a private address on the inbound subdomain
  -> Email Worker (infra/alert-worker)
  -> POST the scheduled task's /fire URL
  -> a new thread in the Showbook project
```

Axiom's own Claude Code notifier needs its paid plan; the free plan has email
and Discord only. The monitors cover Showbook and Vacation Price Tracker, so
this does too. The plain email to the operator stays as a second notifier and
does not depend on any of this.

## What starts a run

The Worker's header comment (`infra/alert-worker/src/index.ts`) has the rules:
authentic Axiom mail, from our Axiom organization, triggered and not resolved.
Everything else is dropped without an answer.

| Limit | Value | Where |
|:--|:--|:--|
| Runs for the same alert (monitor, service and event) | 1 per 60 minutes | `COOLDOWN_MINUTES` in `wrangler.jsonc` |
| Runs in total | 10 per UTC day | `MAX_RUNS_PER_DAY` in `wrangler.jsonc` |
| Calls to the task | 30 per hour | Anthropic |

Each run uses the operator's Claude plan. The task's saved prompt tells it to
investigate and report, not to change production.

## Private values

This repo is public. Keep these out of it, and never paste the token in a chat:

- the task's fire URL and token (Worker secrets `FIRE_URL` and `FIRE_TOKEN`)
- the receiving address (in the Cloudflare rule and the Axiom notifier only)

## Setup

The subdomain already has Email Routing on (see `email-forwarding.md`).

1. **Token.** Open the task "Investigate Axiom alerts" at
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

## When no run starts

Look at Workers & Pages > `axiom-alerts-to-claude` > Logs. No line at all means
the mail never reached the Worker: check the routing rule and the notifier.

| Log line | Meaning |
|:--|:--|
| `alert.fired` | The task accepted the alert. Look for its thread |
| `alert.ignored`, `cooldown` or `daily_limit` | A limit above |
| `alert.ignored`, `not_triggered` | A resolved alert, or Axiom reworded its email: fix `readAlert` |
| `alert.ignored`, `dmarc` / `from` / `org` / `no_monitor` / `too_large` | Not accepted as one of our alerts. If a real one is refused, Axiom changed its sender or links |
| `alert.fire_failed` with `status` | 401: token replaced or deleted, make a new one. 403: the account can't use the endpoint. 404: wrong URL. 400: the task is paused. 429: hourly limit. 500 or 503: a problem at Anthropic. The mail server tries again later |
| `alert.pending` | The same alert arrived twice within two minutes. The mail server tries again later |
| `alert.fire_timeout` | No answer in 30 seconds. The run may have started, so it is not retried |
| `alert.confirm_failed` | The run started, but the Worker couldn't store that. The same alert may start another run after two minutes instead of an hour |

To stop runs, detach the "Claude" notifier from the monitors in Axiom. The
plain email alerts carry on. Pausing the task or deleting its token instead
leaves the Worker refusing mail, which the sender keeps retrying and then
bounces.
