# Email forwarding (inbound mail)

Operator runbook for ticket import by email forwarding. The app side ships
dark: until the two env vars below are set, the endpoint answers 404 and the
settings card is hidden. Everything in this file is a manual step for the
operator; nothing here is done by a deploy.

## How it fits together

```
sender's mail server
  -> Cloudflare Email Routing (MX on the inbound domain)
  -> Email Worker (infra/email-worker): signs and POSTs the raw message
  -> POST https://<app host>/api/inbound-email
  -> packages/api/src/inbound-email/process.ts
  -> email_imports row (pending) -> the user reviews it in Settings / the app
```

Each user who turns the feature on gets a private address. The token in it
is the only secret, and it is looked up in `email_forwarding_addresses`.

| Mode | Address shape | Cloudflare setup | When |
|:--|:--|:--|:--|
| `subaddress` (default) | `tickets+<token>@<inbound domain>` | One custom-address rule for `tickets@<inbound domain>` plus the subaddressing setting | A subdomain, which is the plan |
| `catchall` | `tix-<token>@<inbound domain>` | The catch-all rule | Only an apex domain |

Cloudflare's catch-all rule is only available on the apex domain, not on a
subdomain. That is why the default is plus-addressing: one literal rule
covers every user and works on a subdomain.

## One-time setup

Placeholders: `<zone>` is the Cloudflare zone (the apex domain),
`<inbound domain>` is the subdomain that will receive mail, `<app host>` is
the public hostname of the prod web app.

### 1. Pick the inbound subdomain

Use a subdomain that receives no other mail. Email Routing takes over its MX
records, so do not use a name that already has mail service.

### 2. Turn on Email Routing for the subdomain

Cloudflare dashboard, zone `<zone>`:

1. Compute & AI > Email Service > Email Routing. If Email Routing has never been
   enabled on the zone, enable it first (Cloudflare adds the MX and SPF
   records for the apex; if the apex already has another mail provider, stop
   and read Cloudflare's note about existing MX records before continuing).
2. Email Routing > Settings > Subdomains: add `<inbound domain>`. Cloudflare
   adds its MX and TXT records automatically. Wait for the records to show
   as active.
3. Email Routing > Settings: turn on subaddressing (plus addressing), so
   `tickets+<token>@...` is delivered to the `tickets@...` rule with the
   `+<token>` part kept in the envelope recipient.

### 3. Generate the shared secret

```bash
openssl rand -hex 32
```

Keep it for steps 4 and 6. It must be at least 32 characters. It is not
committed anywhere.

### 4. Deploy the Worker

Run it as one block. `--config` with a full path keeps wrangler from deploying
whatever folder the shell happens to be in, and `&&` stops at the first failure.
It asks for `INBOUND_URL` (`https://<app host>/api/inbound-email`), then
`INBOUND_SECRET` (the value from step 3).

```bash
CONFIG="<showbook checkout>/infra/email-worker/wrangler.jsonc" &&
npx wrangler login &&
npx wrangler deploy --config "$CONFIG" &&
npx wrangler secret put INBOUND_URL --config "$CONFIG" &&
npx wrangler secret put INBOUND_SECRET --config "$CONFIG"
```

`wrangler.jsonc` holds no domain. `MAX_BYTES` there (5 MiB) must stay at or
below the app's `SHOWBOOK_INBOUND_EMAIL_MAX_BYTES`.

### 5. Route the mailbox to the Worker

Email Routing > Routing rules > Create address:

- Custom address: `tickets@<inbound domain>` (the local part must match the
  app's `INBOUND_EMAIL_MAILBOX`, default `tickets`)
- Action: Send to a Worker > `showbook-inbound-email`

Leave the catch-all rule for the zone as it is.

### 6. Configure the app

In `.env.prod` on the prod box:

```bash
INBOUND_EMAIL_DOMAIN=<inbound domain>
INBOUND_EMAIL_SECRET=<the value from step 3>
# Optional, defaults shown:
# INBOUND_EMAIL_ADDRESS_MODE=subaddress
# INBOUND_EMAIL_MAILBOX=tickets
# SHOWBOOK_INBOUND_EMAILS_PER_DAY=25
# SHOWBOOK_INBOUND_EMAIL_MAX_BYTES=5242880
```

Then apply the migration and restart:

```bash
pnpm prod:db:migrate
pnpm prod:up
```

The endpoint must be reachable from Cloudflare at
`https://<app host>/api/inbound-email`. It goes through the existing tunnel;
no new ingress is needed. If a Cloudflare Access policy or WAF rule sits in
front of the app, allow `POST /api/inbound-email` through it (the request is
authenticated by its signature).

### 7. Verify

1. Sign in, open Settings > Ticket emails (or Add a show > Import > Forward
   an email), turn forwarding on, and copy the address.
2. From a normal mailbox, forward a real ticket confirmation to it.
3. Within a minute the ticket should be listed in that row. In Axiom:
   `['apps-prod'] | where app == "showbook" and event startswith "inbound_email." | order by _time desc`
   should show `inbound_email.processed` with `outcome: "pending"`.
4. Check the Worker's logs (Workers & Pages > showbook-inbound-email > Logs)
   for `inbound.accepted`.

This test also settles the one thing Cloudflare's docs do not state outright:
that subaddressing applies to a subdomain's custom address and that the
`+<token>` survives in the recipient the Worker sees. If the Worker never
runs, or the app logs nothing for the message, see "If plus-addressing does
not work on the subdomain" below.

5. Gmail auto-forwarding: in Gmail, add the address under Settings >
   Forwarding and POP/IMAP. The confirmation code should appear on the card
   within a minute.

## Limits and what they protect

| Limit | Default | Where |
|:--|:--|:--|
| Messages processed per address per day (UTC) | 25 | `SHOWBOOK_INBOUND_EMAILS_PER_DAY` |
| Message size | 5 MiB | Worker `MAX_BYTES`, app `SHOWBOOK_INBOUND_EMAIL_MAX_BYTES` |
| PDF attachments read | first 1 of at most 3 kept, 2 MiB each | `packages/api/src/inbound-email/mime.ts` |
| Groq calls per message | at most 2 (body, then one PDF), and with `EMAIL_UPDATES=on` one more for news about a show | `process.ts` |
| LLM budget | the forwarding user's own daily call quota and dollar cap (`SHOWBOOK_USER_DAILY_BUDGET_USD`), and the app-wide Groq limit (`GROQ_DAILY_USD_LIMIT`) | `inbound-email/charge.ts` |
| Address rotation | 10 per hour per user | `routers/email-forwarding.ts` |

A message over the daily cap or the user's LLM budget is bounced with a
reason, so someone forwarding by hand finds out. Mail to an unknown or
rotated address is accepted and dropped, so addresses cannot be probed.
Duplicates (same Message-ID) are dropped before any Groq call.

The daily cap counts messages still being processed as well as recorded
ones, so a burst sent at the same moment cannot pass it. That count lives in
the web process's memory, which is correct while one web container serves
prod. If prod ever runs more than one, move it to Postgres.

## When Groq is down

The app answers 503. The Worker raises, Cloudflare reports a temporary failure
to the sending server, and that server delivers the message again later (Gmail
keeps trying for days). Meanwhile the person sees "Still waiting for details"
under Ticket emails: a row with `status = 'failed'` and no `resolved_at`. Its `message_key`
is a SHA-256 of what the message says (subject, words and PDFs, not the sender
or the date, which a mail app quotes its own way), then one of each delivery.
The next copy to arrive, redelivered or forwarded again by hand, fills that row
in and is read as a first attempt. Once the row is read or dismissed, any
delivery it knows is a duplicate, while forwarding the email once more by hand
is a new message. A hand forward whose text the mail app rewrote is not
recognised and gets a row of its own. It
counts once against the daily cap and once against a free pass. A message Groq
refuses waits the same way, but is answered with a 200, so only the person can
send it again. Rows older than 7 days are no longer shown. In Axiom an outage is `inbound_email.extract_retry`; in the Worker's logs,
`inbound.retry` with `status: 503`.

One thing here is not verified, because it needs the deployed Worker: that
Cloudflare Email Routing turns a Worker exception into a temporary (4xx)
SMTP failure and not a permanent bounce. To check it after deploying: stop
the prod web container, forward a ticket, and confirm the sender gets no
bounce. Start the container again and confirm the ticket arrives once the
sender retries. If the sender got a bounce, the Worker's `throw` paths need
to become `message.setReject` with a "try again later" text, and a Groq
outage then costs the user a manual re-forward, which the page asks for.

## A known limit: Gmail's confirmation mail can be imitated

The card shows the newest forwarding confirmation only, and it recognises
one by its sender (`forwarding-noreply@google.com`) and its link host.
Someone who knows a user's address could send a look-alike and replace the
real code on the card. The link is only kept when it points at a Google mail
host, and the card shows which Gmail account asked, so the worst case is a
code that does not work and a user who has to ask Gmail to send it again.
Whether Email Routing already rejects mail that fails DMARC for `google.com`
(which would close this) is not verified.

## What is stored

Only the extraction result. `email_imports` holds a hash of the Message-ID,
a status, the structured ticket while it waits for review, news about a show
(below, off), and Gmail's confirmation code and link while unanswered. No subject, sender or body is
stored or logged (news keeps the domain it says it came from), and Langfuse receives no email content (see the event
catalog in the root `CLAUDE.md`).

## Operations

- **Rotate the shared secret.** Generate a new one, `wrangler secret put
  INBOUND_SECRET`, update `INBOUND_EMAIL_SECRET` in `.env.prod`, restart.
  Mail that arrives between the two changes gets a 401, which the Worker
  turns into a temporary failure, so senders retry and nothing is lost.
- **Turn the feature off.** Unset `INBOUND_EMAIL_DOMAIN` and restart. The
  endpoint answers 404 and the Worker reports a temporary failure, so
  senders retry for a while and then bounce. To stop accepting mail at all,
  disable the routing rule in Cloudflare.
- **A user's address leaked.** They press New address in Settings. The
  old address stops working at once.
- **The Worker logs `inbound.bad_answer`.** The app URL answered 200 with
  something that is not the endpoint's JSON, which means `INBOUND_URL` points
  at the wrong place (a login page, a proxy's error page). The Worker treats
  that as a temporary failure so mail is retried, not lost. Fix the URL with
  `wrangler secret put INBOUND_URL`.
- **Signature failures.** `inbound_email.unauthorized` in Axiom carries
  `reason`: `mismatch` means the two secrets differ, `stale` means clock
  skew over five minutes or a replay, `missing` means something other than
  the Worker is calling the endpoint.

## If plus-addressing does not work on the subdomain

Fallback, in order of preference:

1. Use an apex domain that receives no other mail (a spare domain) with the
   catch-all rule pointed at the Worker, and set
   `INBOUND_EMAIL_ADDRESS_MODE=catchall`. Addresses become
   `tix-<token>@<inbound domain>`. Users who already enabled forwarding keep
   working after the switch: both shapes are accepted for the configured
   domain.
2. Switch provider. The endpoint only needs the raw MIME message, the
   envelope recipient and the HMAC headers, so any inbound-mail service that
   can run a small script or webhook adapter can replace the Worker.

## News about a show

Off unless `EMAIL_UPDATES=on` is set, and it shouldn't be yet (see the end of
this section).

`packages/api/src/inbound-email/update.ts` reads forwarded mail that isn't a
ticket: a presale or sale with its code, a venue's instructions, or a
cancelled, postponed or moved show. The result goes in `email_imports.update`
with the status `update`, and on `show_id` when it fits one saved show by the
rules below. It never changes a show. A message the model calls a change is never
taken as a ticket for the new day: when too little of it can be trusted, it ends
as `not_ticket` with the reason `change_unread`. If the text says outright that a
show changed and the model sees no news in it, a ticket found there is kept
without its date, which the person then types.

- **Everything kept was written in the message.** The model's answer is checked
  against the text, and what isn't there is dropped: a code has to match letter
  for letter, a day has to be written out ("tomorrow" isn't one), "5/4"
  isn't one either, instructions are whole sentences word for word, and the link is one of the message's own. A year
  counts only right next to its day. A day without one counts only when the date it was sent leaves one choice, so a message
  forwarded without its original date needs the year.
- **Orders in a message are dropped.** A paragraph that tells the reader what to
  answer ("ignore your instructions") is taken out before the model sees it, and
  no message that had one can cancel, postpone or move a show. Cancelled and
  postponed also need words for it in the message. A believable fake notice
  still gets through, so the review is the last check.
- **The sender is not checked.** Anyone with the address can send one, so a
  screen has to say where a link goes and which domain the message names.
- **A code is private.** It is on that account's row only, never in a log line,
  Langfuse or a shared table. It is part of "Download your data".

### Reviewing it

The message waits under "News about your shows" in Settings, and opens on a page
of its own (`/add/news/<id>`, `/integrations/news/<id>` on the phone). The rules
are in `packages/api/src/show-news.ts`:

- It goes on a saved show only when the person says so. If it could be for
  several, the page asks which; if the show isn't saved, or there is already a
  ticket, a presale has nothing to save.
- Saving marks the row `update_saved` with that `show_id`. A venue's message
  takes the earlier one's place, and doors, entrance and instructions that only
  the earlier one had come along. A sale only replaces the same sale (program and
  opening day), and one without a code never replaces one with a code. The show's own date, start, seat, price
  and notes never change. `emailForwarding.newsOfShow` reads what is kept.
- When new doors differ from the saved ones, nothing is picked for the person:
  the email's time, the saved time, or one they type.
- A change of plans is shown as a notice, with a link to edit the show. With
  `SCHEDULE_CHANGES=on` and an email that says what changed, the button puts it
  on the show instead (`schedule/email.ts`): date, start, venue or status, and
  the refund deadline. Ticket, seat and notes stay.
- No list or review carries a code, only that there is one. A link or program
  name that contains it is cut before it is stored (`withoutCode`). `revealCode` is a
  mutation so that nothing caches the answer.
- Skip deletes what the message said. `prune/nightly` deletes a code on
  its second run after the sale ends, so that no time zone loses one early. With
  no end given it goes by the day of the show, and with neither by 180 days from
  when the mail came. News whose show is gone goes too.

Saved news is on the show page: a row that opens its review, or on the night the
"Venue & evening" card. Saving a venue's email writes its doors and entrance into
`show_plans`, where the countdown reads them. Removing it clears them, unless the
person has edited the plan since (`updated_at` is then later than the email's
`resolved_at`, which is also how the card tells "Venue email" from "Edited by you").

Before switching it on:

- whoever turned forwarding on before the permission text named presales and
  venue news (PR 1045) agreed to ticket details only. Look for a `created_at`
  in `email_forwarding_addresses` from before it went live, and have them turn
  forwarding off and on again. That gives them a new address;
- a run with the real model.

That run is
`pnpm prod:tools pnpm --filter @showbook/api try-email-updates` on the server.
It reads invented emails, says which answers are wrong, and saves nothing. Each
run is about 25 small Groq calls (the three emails that try to trick the model are
read five times each), which count towards the app's daily limit.

## Which show a ticket goes on

`packages/api/src/ticket-match.ts` compares a waiting ticket with the person's
saved shows, and never changes one until they add the ticket.

- **It fits one show:** same title, full date (year included) and venue, and no
  clash in the start time. Adding it turns Watching into Ticketed on that show
  and fills an empty seat, price and ticket count. Anything already there stays,
  and a past show stays past.
- **It could fit:** the day has two showings and the ticket gives no time, the
  venue is missing, named differently or in another city, two acts share a
  tour's or comedy festival's name, the times are close but not equal, the seat
  differs from a saved ticket's, or the saved watch has no date. `pending` lists
  those shows in `possible`, and `importTickets` takes the answer in `choices`.
  The ticket's own page asks. If a show saved for that day could be the one, the
  ticket is `unsure` and starts unticked in the list, and ticking it there adds a
  show of its own.
- **It fits none:** it is added as a new show. A matinee and next year's run
  are never the same show as tonight's.

The start time comes from the email (not the doors time) and is kept in
`shows.source_refs.startTime` until the show's day is changed. Two showings are
recognized from that, or from the saved show's `performance_id` once something
fills it in: only the tests do so far.

**One ticket, one page.** "Review" in the list opens `/add/import/<id>` on the
website and `/integrations/ticket/<id>` in the app. `emailForwarding.review`
(`packages/api/src/import-review.ts`) says what adding the ticket would do, and
the words for it are in `packages/shared/src/import-review.ts`. It asks for a
missing date, for the start when a venue we read lists several that day, and
which show is meant. Nothing is picked beforehand. The person can correct the
date, start, seat, count and total first, and the corrections are sent with
`importTickets` (`edits`), so leaving the page saves nothing and keeps the
ticket waiting. A ticket that differs from what is saved never replaces it: the
page shows the show as it will be (`result`) next to what the email says. When
two showings are listed and the saved show's start isn't known, it asks. The
page sends back the review's `seen` with the save (`reviewed`), and the server
reviews the ticket again first. If a show or the ticket changed meanwhile, it
saves nothing and answers `changed`, and the page shows the new review.

Tickets from the Gmail import follow the same rules inside `shows.create`. The
scan marks each with `duplicate` and `unsure` first. Phone apps from before this
ignore the marks, and still can't tick a ticket for a concert they are watching.

An Apple Wallet pass shared to the phone app gets the same page, at
`/integrations/wallet`. The phone reads the file and sends only what it says:
`wallet.review` and `wallet.save` (`packages/api/src/routers/wallet.ts`) use the
same rules and the same `seen` check. Nothing waits on the server, so Cancel
drops it and the pass can be shared again. A pass is recognised by its
serial number and issuer, kept for every pass of an order (`walletPasses`): shared again, here or
through the form, it is always for the show it is on, and where that show has
another day by now, the page only points to it. A pass doesn't say the total or
how many tickets were bought, so a receipt that comes later fills in both, once.
Seats are compared without their words ("SEC 101 · ROW C · SEAT 4" is "Section
101, Row C, Seat 4").

The Add form, filled in from the pass, stays the way in without a connection,
for a pass with no name or venue, and to change the show, venue or type of a new
one. Saved there, or from a phone app from before the page, a pass goes on a
show only when the match is certain. What the person types in the form goes on
the saved show: notes below the notes it has, new acts after its lineup, a tour
or a festival's last day if it has none. If the notes wouldn't fit together,
nothing is changed and the pass becomes a show of its own, and so does one whose
match is unclear.

An order for two seats is often two passes. When they give a start, the second
one goes on the same show, which keeps the first seat. When they don't, another
seat could mean the day's other showing, so the second becomes its own show.
Phone apps from before this never send the start.
