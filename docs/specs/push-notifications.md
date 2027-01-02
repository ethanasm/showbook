# Push notifications

**State:** the server side is complete and switched off. It starts when
`APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_PRIVATE_KEY` are set
([self-hosting](../self-hosting.md)). [Sale reminders](#sale-reminders) and
[news about what somebody follows](#news-about-what-somebody-follows) start
only with `SHOW_ALERTS=on`, which also shows the sale card on a watched show and
the Show alerts settings (`/preferences/alerts`, `/alerts` in the app), and
[schedule changes](#schedule-changes) only with `SCHEDULE_CHANGES=on`. No store
build can receive a notification yet. The words and rules of alerts are shared:
`packages/shared/src/{sale,alert}-words.ts`.

## From news to phone

1. `queuePush` (`packages/api/src/push/deliver.ts`) writes one row in
   `push_notifications`. Its `dedupe_key` is the kind of news, the show and the
   version of the date it is about, so the same news twice is one row.
2. `push/deliver` runs every minute and takes what is due. Right before
   sending it reads everything again: the account's plan and settings, the
   show, the date. News that no longer holds ends as `skipped` with a reason
   (`expired`, `show_over`, `opted_out`, `muted`, `superseded`, `has_ticket`,
   `not_in_plan`, `no_device`).
3. Each phone has its own row in `push_deliveries`. A run holds a phone for two
   minutes while it sends, so two runs can't both send. After five tries it
   stops. Apple also gets the show's id as the collapse id: if an answer was
   lost and it is sent again, the phone still shows one.

The text on the lock screen is the same for everyone and names no show. The
payload holds the show's path; the app asks the server for the show as whoever
is signed in, and someone else gets "not found".

Rows are deleted after 30 days.

## Quiet hours

Nothing makes a sound between 10 PM and 8 AM, or the hours somebody chose
(`alerts.save`), by the clock where they last used Showbook
(`packages/api/src/time-zone.ts`). Until a phone or browser has said, the venue's clock counts (`push/quiet-hours.ts`).

- News about a show waits until they end. If it would be too late by then, it
  arrives at once, without a sound or a lit screen.
- A sale reminder due in quiet hours goes out when they end, if that is at
  least 10 minutes before the sale. Otherwise it goes out 5 minutes before they
  begin. Somebody who asks for it later than that gets it at the time they
  chose, silently. So does one for a sale whose time we only learned that night.

A muted show (`alerts.muteShow`) sends nothing. Setting a reminder on it turns
it back on.

## Sale reminders

`sales.forShow` answers with what the sale card shows: the public sale and
presales of a show somebody saved, which one is next, the time one was moved
from, when the listing was last read, and whether the official page is off
sale. `sales.setReminder` turns the reminder for one of them on or off, 15
minutes, an hour or a day before. The sale times come from
[Ticketmaster](data-sources.md#ticket-sale-times).

- A show's sales are those of the performance it is tied to, or of every
  performance on its date in the listing it was saved from. A show without a
  date has none.
- A night the ingest joined into a run is found through the run.
- A night saved from a venue's own listing also finds the sales of
  Ticketmaster's performance at the same place and time.
- Before that, `recheckSales` (`packages/jobs/src/recheck-sales.ts`) asks
  Ticketmaster again about a sale whose reminder is due within half an hour or
  that opens within three, if it last asked over two hours ago: five events a
  minute at most. A sale that moved takes its reminder along, and an event
  Ticketmaster says twice it no longer has isn't announced. Without an answer the last known
  time stands, and it asks again 15 minutes later.
- Each minute, before sending, `queueDueSaleReminders`
  (`packages/api/src/sale-reminders.ts`) queues the reminders that are due,
  200 at most. It reads the sale as it is then, so a sale that moved is
  announced at its new time and one that Ticketmaster took off the event isn't
  announced at all. Two sales that open together are one notification. A
  second try checks the sale again too.
- Somebody without a phone, or with notifications off, isn't queued for, so a
  phone that registers during the hour still gets it.
- It is only for shows still being watched, and only in the plan that covers
  the show.

## Schedule changes

Only with `SCHEDULE_CHANGES=on` ([what is stored](schema.md#schedule-changes)):

- `show_changed` when a seller moves, postpones or cancels a saved show. One
  that its owner confirmed from an email isn't announced to them. Only the newest
  change goes out, and not once its owner has seen it on the page.
- `refund_soon` 24 hours before a refund deadline that has a time, or at noon
  the day before one that is only a date.
- `delivery_check` at 9 AM at the venue on the day somebody picked. It stops
  when the show is postponed or cancelled.
- A reminder that was taken away and set again for the same day goes out once.

## News about what somebody follows

With `SHOW_ALERTS=on`, `notices/find` (`packages/jobs/src/find-notices.ts`)
looks every morning, after Ticketmaster and the venue websites were read, at
what was first listed in the last 36 hours. It makes one notice per person for
each act at a venue: a night that was added, a run that goes on longer, a new
show, or a followed artist who joined a bill.

- Following the artist and the venue, or having seen the artist, is one notice
  with more than one reason. Artists only count near the person's own areas;
  a followed venue counts wherever it is.
- What was there before somebody followed isn't news to them, nor is all that
  the first read of a venue's website finds.
- Only a listing's own nights are used. A VIP package for a known night isn't
  an added one.
- A cancelled listing and a night that is over are never news. Each followed
  artist on a bill is said once, also when they join one after another.
- With `SHOW_ALERTS` off the job only notes who is on which bill, so that
  switching it on doesn't make all of that news.
- One notification for each, or a single one, which opens what is new in
  Discover, when there are more than three.
  One notice opens `/notice/<id>`, which the app fills in for whoever is signed in. It
  isn't sent if the night is over or cancelled, or they turned follow alerts off.
- The notice's button opens Discover with that night at the top. Watching it
  is a save of its own and leaves other watched nights alone.

The same notices lead the daily email, one entry for each act (`packages/jobs/src/digest-content.ts`).

## Phones

The app makes one random id per installation. `push.register` ties it and
Apple's address to an account; registering as somebody else drops the last
account's row and what was waiting for it. `push.revoke` ends it at sign-out.
Signing out offline can't reach the server, so the app also gives up its
address with Apple, which then answers that the address is dead and the server
deletes it. A phone whose owner said no is registered without an address. So
is one Apple hasn't answered within 15 seconds, and it registers again when the
address comes.

The app's side is `apps/mobile/lib/push/` and `components/PushBridge.tsx`.

## Live Activity

On the day of a show with a ticket, the iPhone app puts it on the lock screen
and in the Dynamic Island. The website and iPad have the show's Overview.

- It starts when the app is opened within four hours of the doors, or of the
  start when the doors aren't known. Once the show is over the app takes it
  away when it is next opened. Without a known end it says "Started" and never
  that the show is over.
- iOS ends any after eight hours and can leave that one on the lock screen for
  four more. expo-widgets doesn't list an ended one, so signing out or hiding
  the details can't change it. Patch that before this ships.
- `livePlan` (`packages/shared/src/utils/live-plan.ts`) decides what it says.
  iOS draws it without running the app, so a countdown is iOS's own timer, and
  `later` is what to say once its moment has passed. Nothing updates it in the
  background yet, so a show that moves is only corrected when the app is opened.
- It has the title, place, seat and times, never a price, an order or a note.
  "Hide while locked", on the page the show's Live Activity row opens, keeps
  all of that out of it. The choice stays on the phone and ends with sign-out.
- One that somebody swiped away comes back only from that page.
- With Free, Pass and Pro on it is for Pro, and for the show the pass is on.

`lib/live-activity/session.ts` keeps it true to the show and to who is signed
in, `components/LiveActivityBridge.tsx` feeds it, and
`native-preview/live-activity.tsx` draws it. The lock screen cuts a card off at
160 points, so its text doesn't grow with the phone's text size.

## The preview build

`lib/push/native.ts` and `lib/live-activity/native.ts` are `null`, so the
published app never mentions notifications or Live Activities. The native code is in `apps/mobile/native-preview/`, and only
the iPhone journey in `.github/workflows/mobile-ios.yml` builds it, after
`prepare.mjs` adds the packages, the config plugins and the code to its
checkout. The same build has a minimal widget. It is kept out
of `package.json` and `app.config.ts` because a change to either sends the next
merge to the app stores.

To ship it: move the packages and plugins into the app, set up the push
entitlement and App Group with Apple, and raise the version.

## Checks

- Rules, retries and two workers at once: `packages/api/src/__tests__/push.integration.test.ts`
- Sale reminders: `packages/api/src/__tests__/sale-reminders.integration.test.ts`, and the second look at Ticketmaster in `packages/jobs/src/__tests__/recheck-sales.integration.test.ts`
- News about follows: `packages/jobs/src/__tests__/find-notices.integration.test.ts` and, from a new night to a saved one, `apps/web/journeys/notices.journey.ts`
- Through the real worker, over HTTP/2 to a stand-in for Apple: `apps/web/journeys/push.journey.ts`
- Registration, sign-out and links in the app: `apps/mobile/lib/__tests__/push.test.ts`
- The Live Activity: `packages/shared/src/__tests__/live-plan.test.ts`, `apps/mobile/lib/__tests__/live-activity*.test.ts` and `apps/mobile/web-tests/live-activity.spec.ts`
- On a simulator: [journey tests](journey-tests.md#on-an-iphone)

Apple's own delivery to a signed build on a real phone is not covered by any of
them.
