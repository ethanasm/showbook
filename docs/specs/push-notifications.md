# Push notifications

**State:** the server side is complete and switched off. It starts when
`APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_PRIVATE_KEY` are set
([self-hosting](../self-hosting.md)). [Sale reminders](#sale-reminders)
and [schedule changes](#schedule-changes) queue notifications, neither is
switched on, and no store build can receive one.

## From news to phone

1. `queuePush` (`packages/api/src/push/deliver.ts`) writes one row in
   `push_notifications`. Its `dedupe_key` is the kind of news, the show and the
   version of the date it is about, so the same news twice is one row.
2. `push/deliver` runs every minute and takes what is due. Right before
   sending it reads everything again: the account's plan and settings, the
   show, the date. News that no longer holds ends as `skipped` with a reason
   (`expired`, `show_over`, `opted_out`, `superseded`, `has_ticket`,
   `not_in_plan`, `no_device`).
3. Each phone has its own row in `push_deliveries`. A run holds a phone for two
   minutes while it sends, so two runs can't both send. After five tries it
   stops. Apple also gets the show's id as the collapse id: if an answer was
   lost and it is sent again, the phone still shows one.

The text on the lock screen is the same for everyone and names no show. The
payload holds the show's path; the app asks the server for the show as whoever
is signed in, and someone else gets "not found".

Rows are deleted after 30 days.

## Sale reminders

`sales.forShow` lists the public sale and presales of a show somebody saved,
and `sales.setReminder` turns the reminder for one of them on or off. Both
answer "not found" while push is off. The sale times come from
[Ticketmaster](data-sources.md#ticket-sale-times).

- A show's sales are those of the performance it is tied to, or of every
  performance on its date in the listing it was saved from. A show without a
  date has none.
- A night the ingest joined into a run is found through the run.
- Each minute, before sending, `queueDueSaleReminders`
  (`packages/api/src/sale-reminders.ts`) queues the sales that open within the
  hour, 200 at most. It reads the sale as it is then, so a sale that moved is
  announced at its new time and one that Ticketmaster took off the event isn't
  announced at all. Two sales that open together are one notification. A
  second try checks the sale again too.
- Somebody without a phone, or with notifications off, isn't queued for, so a
  phone that registers during the hour still gets it.
- It is only for shows still being watched, and only in the plan that covers
  the show.

Before this is switched on: sale times are read once a night, so a sale moved
on its last day is announced at the old time. They need another look on that
day. An event that Ticketmaster stops listing altogether keeps its last known
sales and would still be announced; that second look has to catch it. There are
also no quiet hours.

## Schedule changes

Only with `SCHEDULE_CHANGES=on` ([what is stored](schema.md#schedule-changes)):

- `show_changed` when a seller moves, postpones or cancels a saved show. One
  that its owner confirmed from an email isn't announced to them.
- `refund_soon` 24 hours before a refund deadline that has a time, or at noon
  the day before one that is only a date.
- `delivery_check` at 9 AM at the venue on the day somebody picked. It stops
  when the show is postponed or cancelled.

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

## The preview build

`lib/push/native.ts` is `null`, so the published app never mentions
notifications. The native code is in `apps/mobile/native-preview/`, and only
the iPhone journey in `.github/workflows/mobile-ios.yml` builds it, after
`prepare.mjs` adds the packages, the config plugins and the code to its
checkout. The same build has a minimal widget and Live Activity. It is kept out
of `package.json` and `app.config.ts` because a change to either sends the next
merge to the app stores.

To ship it: move the packages and plugins into the app, set up the push
entitlement and App Group with Apple, and raise the version.

## Checks

- Rules, retries and two workers at once: `packages/api/src/__tests__/push.integration.test.ts`
- Sale reminders: `packages/api/src/__tests__/sale-reminders.integration.test.ts`
- Through the real worker, over HTTP/2 to a stand-in for Apple: `apps/web/journeys/push.journey.ts`
- Registration, sign-out and links in the app: `apps/mobile/lib/__tests__/push.test.ts`
- On a simulator: [journey tests](journey-tests.md#on-an-iphone)

Apple's own delivery to a signed build on a real phone is not covered by any of
them.
