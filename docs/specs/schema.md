# Showbook — Entity Schemas

All entity definitions for Showbook. Field types, constraints, relationships, and derivation rules.

---

## Show

The core entity. A live event as it relates to the user — both objective event data and the user's personal record of attending (or wanting to attend).

| Field | Type | Nullable | Source | Notes |
|-------|------|----------|--------|-------|
| `id` | uuid | no | generated | PK |
| `user_id` | FK → User | no | system | Owner |
| `kind` | enum | no | user input | `concert` · `theatre` · `comedy` · `festival` |
| `state` | enum | no | derived + user action | `past` · `ticketed` · `watching` — see State Machine below |
| `venue_id` | FK → Venue | no | user input → matched | |
| `date` | date | no | user input or enrichment | Start date. For festivals, this is day 1 |
| `end_date` | date | yes | user input | Only used for multi-day festivals. Null for single-day shows |
| `performance_id` | uuid | yes | system | The Performance this is for, when it is known |
| `listed_production_id` | uuid | yes | system | What it was saved from on a venue's own website. Names its stage, also once the listing has left Discover. Cleared when the show moves to another venue |
| `seat` | string | yes | user input | e.g. "ORCH L · 14", "GA FLOOR". Null for `watching` |
| `price_paid` | decimal | yes | user input | What the user actually paid. Null for `watching` |
| `tour_name` | string | yes | enrichment (setlist.fm) | |
| `setlist` | string[] | yes | enrichment (setlist.fm) | Song titles in order. Concert only. Null pre-show |
| `photos` | string[] | yes | user upload | URLs to stored media in Cloudflare R2. See Photo Storage below |
| `source_refs` | jsonb | yes | system | `{ setlistfm_id, ticketmaster_event_id }` — for re-fetching and dedup |
| `created_at` | timestamp | no | system | |
| `updated_at` | timestamp | no | system | |

### Derived fields (not stored)

| Field | Derivation |
|-------|-----------|
| `countdown` | `date - now()`, rendered as "12 days", "3 weeks", etc. |
| `setlist_count` | `length(setlist)` |
| `headliners` | Query `show_performers WHERE role = headliner ORDER BY sort_order` |
| `support` | Query `show_performers WHERE role = support ORDER BY sort_order` |
| `cast` | Query `show_performers WHERE role = cast ORDER BY sort_order` |
| `cover_image_url` | Primary headliner's `image_url` from Performer, if available. Otherwise generated gradient from `kind` |

### Indexes

- `(user_id, state)` — fast filtering by state on the Shows page
- `(user_id, date)` — calendar view, chronological ordering
- `(user_id, kind)` — kind-based filtering and stats
- `(venue_id)` — venue show count, Map page inspector

### Photo Storage

Photos are stored in **Cloudflare R2** (S3-compatible, zero egress fees).

**Why R2:** Egress is free. Every other object store (S3, GCS, Azure Blob) charges per-byte when images are viewed. For an app that renders show cards with photos on every page load, egress costs dominate. R2 eliminates that entirely. Storage cost is $0.015/GB/month — a user with 500 photos at 2MB each = 1GB = $0.015/month.

**Upload flow:**
1. User selects photo(s) in the Add flow
2. Client uploads to backend (or directly to R2 via presigned URL)
3. Backend generates resized variants:
   - `thumb` — 200px wide, used in Shows list rows and cards
   - `card` — 600px wide, used in show detail hero
   - `full` — original resolution, used in photo gallery / zoom
4. All 3 variants written to R2 under a predictable key structure
5. URLs stored in Show's `photos` array

**R2 key structure:**
```
showbook/{user_id}/shows/{show_id}/photos/{photo_id}/thumb.webp
showbook/{user_id}/shows/{show_id}/photos/{photo_id}/card.webp
showbook/{user_id}/shows/{show_id}/photos/{photo_id}/full.webp
```

**What gets stored on Show:**
The `photos` field is a string[] of photo IDs (not full URLs). URLs are constructed at render time from the ID + known R2 bucket domain + variant suffix. This avoids storing 3 URLs per photo and makes it easy to change the CDN domain later.

```json
{
  "photos": ["ph_abc123", "ph_def456"]
}
```

Resolved URL: `https://media.showbook.app/showbook/{user_id}/shows/{show_id}/photos/ph_abc123/card.webp`

**Format:** WebP for all variants. Good compression, universal browser support. Convert from JPEG/PNG/HEIC on upload.

**CDN:** R2 supports custom domains (e.g. `media.showbook.app`) with Cloudflare's CDN automatically in front. No additional caching layer needed.

**Deletion:** When a user removes a photo or a `watching` show is auto-deleted, delete the R2 objects. Cascade from show deletion → list photo IDs → delete R2 keys. Can be async (queue a cleanup job).

---

## Show State Machine

Three states. Watching shows auto-delete on expiry.

```
  User adds past show ──────────────────────────────► [PAST]
                                                        ▲
  User saves from Discover ───────► [WATCHING]          │
                                        │               │
                                        │ User buys     │ date passes (auto),
                                        │ tickets       │ or "I went"
                                        │               │
                                        ▼               │
  User adds future show ──────────► [TICKETED] ─────────┘
  with seat/price

  [WATCHING] + date passes ──► AUTO-DELETE (silently removed)
```

| From | To | Trigger | Side effects |
|------|----|---------|-------------|
| *(new)* | `watching` | User taps "Watch" on Discover announcement | Creates Show with minimal data (headliner, venue, date, kind). Links to announcement via `show_announcement_link` |
| *(new)* | `ticketed` | User adds future show via Add flow with seat/price | Full enrichment pipeline runs |
| *(new)* | `past` | User adds show via Add flow with past date | Full enrichment pipeline runs. Setlist.fm queried immediately |
| `watching` | `ticketed` | User taps "I have tickets", enters seat/price | Enrichment pipeline runs for any missing data |
| `ticketed` | `past` | Automatic — the night is over at the venue (see below) | `shows/nightly`. Triggers setlist.fm enrichment for concerts |
| `ticketed` | `past` | User taps "I went", offered from the show's day (`shows.updateState` refuses it earlier) | None at once; the nightly setlist retry covers it |
| `past` | `ticketed` | User taps Undo after "I went" | None |
| `past` | `past` | User picks Attended, Missed or Sold on the show (`shows.setAttendance`) | None |
| `watching` | *(deleted)* | Automatic — the night is over at the venue (see below). Never for a watch without a date | `shows/nightly`. Row removed. Announcement remains in Discover (already aged out by then) |

**When a night is over** (`showOverAt` in `packages/shared/src/utils/venue-time.ts`): 4 AM at the venue on the morning after the last day (a festival's `end_date`, else `date`), or the performance's known end if that is later. A venue whose zone isn't known waits until the day has ended everywhere, which is 16:00 UTC the next day. A linked performance that moved to a later date moves this with it, and one that is postponed holds it open. The apps show a ticketed show as past by the phone's own clock in the meantime.

**Missed or sold:** `shows.attendance` is null for a show its owner went to, else `missed` or `sold`. Only a past show can have it, and leaving `past` clears it. The show keeps its notes, photos and price, but it stays out of every count of what someone has seen: totals, seasons, artists, venues, songs, the map, setlist matching and the year's playlist. Use `wasThere()` (`packages/api/src/was-there.ts`) in a query and `countsAsSeen()` (`packages/shared`) elsewhere. Spending still includes it.

**Memories:** `shows.addMemory` adds words below `notes`. `shows.memory_ids` keeps the id the device gave each one, so a memory sent again after a lost reply isn't added twice.

---

## Show plan

What someone wrote down about getting in to one of their shows, in `show_plans`: one row per show at most, deleted with it. All of it is optional. Only a venue email they chose to save fills in doors and entrance for them.

| Field | Type | Notes |
|---|---|---|
| `show_id` | uuid | Primary key, and the Show it belongs to |
| `for_date` | date | The show's date when the times were saved. They count only while the show is still on that day |
| `doors_time`, `ends_time` | time | On the venue's clock |
| `entrance`, `entry_notes` | text | "North gate", "Clear bags only" |
| `updated_at` | timestamp | |

`showClock` in `packages/api/src/show-clock.ts` puts a show's evening together: the start comes from its listing, else from the ticket or its owner (`source_refs.startTime`); the end from the plan, else the listing. Every screen decides what to show from the result with `showNight` (`packages/shared/src/utils/show-night.ts`).

---

## Performer

Unified entity for anyone who appears in a show — headliner, support act, theatre cast member. The term "performer" avoids the ambiguity of "artist" (which implies musicians only).

| Field | Type | Nullable | Source | Notes |
|-------|------|----------|--------|-------|
| `id` | uuid | no | generated | PK |
| `name` | string | no | user input or enrichment | Canonical display name |
| `setlistfm_mbid` | string | yes | setlist.fm / MusicBrainz | For concert performers. Used to fetch setlists |
| `ticketmaster_attraction_id` | string | yes | Ticketmaster | For event matching + image fetching |
| `upcoming_events` | integer | yes | Ticketmaster `upcomingEvents._total` | How many shows it has coming up anywhere: how big an act it is |
| `image_url` | string | yes | TM `/attractions/{id}` | Artist image. Quality varies. Null until fetched |
| `created_at` | timestamp | no | system | |

### Creation rules

Performers are created lazily — not from a master database, but when:
- User enters a headliner/support in the Add flow → search TM/setlist.fm → match or create
- TM event data includes attraction IDs → match existing or create
- User manually enters a theatre cast member → create with name only (no external IDs)
- LLM extracts names from a playbill photo → create with name only

### Deduplication

Match on `ticketmaster_attraction_id` first, then `setlistfm_mbid`, then case-insensitive name. Show candidates when more than one match exists.

---

## show_performers (join table)

Links Shows to Performers with role and ordering.

| Field | Type | Nullable | Notes |
|-------|------|----------|-------|
| `show_id` | FK → Show | no | |
| `performer_id` | FK → Performer | no | |
| `role` | enum | no | `headliner` · `support` · `cast` |
| `character_name` | string | yes | Theater only — the role they played, e.g. "Elphaba" |
| `sort_order` | integer | no | Display ordering within the role group |

**Composite PK:** `(show_id, performer_id, role)` — a performer could theoretically be both headliner and cast (unlikely but the schema allows it).

### Examples

A concert: Radiohead at MSG with Massive Attack opening
```
show_performers:
  (show_1, radiohead_id, headliner, null, 1)
  (show_1, massive_attack_id, support, null, 1)
```

A theatre show: Wicked with specific cast
```
show_performers:
  (show_2, wicked_id, headliner, null, 1)          -- "Wicked" is the headliner (the production)
  (show_2, cynthia_erivo_id, cast, "Elphaba", 1)
  (show_2, kristin_chenoweth_id, cast, "Glinda", 2)
```

A festival: Outside Lands with multiple headliners
```
show_performers:
  (show_3, radiohead_id, headliner, null, 1)
  (show_3, lcd_soundsystem_id, headliner, null, 2)
  (show_3, metallica_id, headliner, null, 3)
  (show_3, opener_1_id, support, null, 1)
  (show_3, opener_2_id, support, null, 2)
  ...
```

---

## Venue

Canonical venue entity. All shows and announcements reference this by FK.

| Field | Type | Nullable | Source | Notes |
|-------|------|----------|--------|-------|
| `id` | uuid | no | generated | PK |
| `name` | string | no | TM or user input | Canonical display name |
| `neighborhood` | string | yes | TM or user input | e.g. "East Village". Not all venues have one |
| `city` | string | no | TM or user input | |
| `state_region` | string | yes | TM or user input | |
| `country` | string | no | TM or user input | |
| `latitude` | float | yes | TM venue data, Google Places or Nominatim | Nullable if geocoding fails — venue still works, just won't appear on Map |
| `longitude` | float | yes | TM venue data, Google Places or Nominatim | Same as above |
| `google_coords_at` | timestamp | yes | system | When latitude/longitude were last written from a Google Places response. Null when they came from anywhere else. Google allows caching coordinates for 30 days, so the nightly venue job re-fetches older ones by place ID |
| `places_lookup_at` | timestamp | yes | system | When Places was last asked about this venue, hit or miss. A venue is not asked about again for 30 days |
| `time_zone` | string | yes | system | IANA zone, worked out from the coordinates on this server by `shows/nightly`. Null without coordinates |
| `ticketmaster_venue_id` | string | yes | Ticketmaster | Primary dedup key. Null for manually-entered venues not on TM |
| `google_place_id` | string | yes | Google Places | Dedup key and the handle for photo and coordinate refreshes. Null if Places has no match |
| `address` | string | yes | Ticketmaster | Street, without the city |
| `entry_guide` | string | yes | Ticketmaster | The venue's own rules as plain text. Shown on the night with the day it was checked |
| `guide_checked_at` | timestamp | yes | system | When the two above were last read |
| `guide_tried_at` | timestamp | yes | system | When they were last asked for, with or without an answer. The nightly job takes the longest ago first |
| `outdoor_source` | string | yes | operator | Link to a page saying its shows are outdoors. Without one, no forecast is asked for |
| `scrape_config` | jsonb | yes | operator | Calendar page to read for shows Ticketmaster doesn't list. See below |
| `created_at` | timestamp | no | system | |

### scrape_config

```json
{ "type": "llm", "url": "https://venue.example/calendar/", "frequencyDays": 7 }
```

Set by an admin on the venue page. The nightly `discover/ingest` job reads the page of every venue whose last successful check is at least `frequencyDays` old; each check is a row in `venue_scrape_runs`. How it works: `data-sources.md` § "Regional theatre / non-TM venues".

### Derived fields (not stored)

| Field | Derivation |
|-------|-----------|
| `show_count` | `COUNT(*) FROM shows WHERE venue_id = this` |
| `kinds` | `SELECT kind, COUNT(*) FROM shows WHERE venue_id = this GROUP BY kind` |
| `first_show` | `MIN(date) FROM shows WHERE venue_id = this` |
| `last_show` | `MAX(date) FROM shows WHERE venue_id = this` |
| `is_followed` | `EXISTS (SELECT 1 FROM user_venue_follows WHERE venue_id = this AND user_id = current_user)` |

### Deduplication strategy

1. Match on `ticketmaster_venue_id` if available — definitive
2. Exact match on `(lower(name), lower(city))` — high confidence
3. If multiple candidates: show them to the user, let them pick or create new
4. Never auto-merge without user confirmation

---

## Announcement

An upcoming event surfaced in the Discover feed. These are **global** — one row per real-world event, shared across all users. User-specific state (watchlisted, dismissed) lives in separate tables.

| Field | Type | Nullable | Source | Notes |
|-------|------|----------|--------|-------|
| `id` | uuid | no | generated | PK |
| `venue_id` | FK → Venue | no | matched from source data | |
| `kind` | enum | no | inferred from TM genre | `concert` · `theatre` · `comedy` · `festival` |
| `headliner` | string | no | source (TM) | Display string. Performer FK matching is best-effort |
| `headliner_performer_id` | FK → Performer | yes | matched from TM attraction | Null if no match found |
| `support` | string[] | yes | source (TM) | Often empty at announcement time |
| `show_date` | date | no | source | |
| `on_sale_date` | datetime | yes | source (TM) | Displayed statically. Not polled |
| `on_sale_status` | enum | no | source (TM) at ingestion | `announced` · `presale` · `on_sale` · `sold_out` · `cancelled` |
| `source` | enum | no | system | `ticketmaster` · `manual` |
| `source_event_id` | string | yes | source | TM event ID. Primary dedup key |
| `discovered_at` | timestamp | no | system | When our ingestion first saw it |

### Lifecycle

- Created by the discovery ingestion pipeline (see `pipelines.md`)
- Never updated after creation (on_sale_status is a snapshot at ingestion time — no polling)
- Pruned by `prune/nightly` once its last night is over at the venue
- User watchlisting creates a Show (`state=watching`) and a `show_announcement_link` row

### Derived fields (not stored)

| Field | Derivation |
|-------|-----------|
| `reason` | `followed-venue` if venue_id ∈ user's followed venues. `nearby` if venue is in user's active region. `tracked-artist` if headliner_performer_id ∈ user's followed performers. Can have multiple reasons |
| `watchlisted` | `EXISTS (SELECT 1 FROM show_announcement_link sal JOIN shows s ON sal.show_id = s.id WHERE sal.announcement_id = this AND s.user_id = current_user)` |

---

## Performance

One performance on one night, in `performances`. A matinee and that evening's show are two rows. An Announcement is the run they belong to, and a Show is one person's ticket to or watch on one of them, linked by `shows.performance_id` when it is known. The three ids never stand in for each other: a show keeps its own id when its performance moves, is cancelled or is pruned.

`recordPerformance` (`packages/api/src/performances.ts`) writes them, found again by `(source, source_id)`. Ticketmaster's come in with `discover/ingest`, one for each event that becomes an announcement. With `VENUE_SHOWS=on`, `publishListings` adds those of a venue's own site, which Discover offers to choose from. A show's page reads its start time from its performance.

| Field | Notes |
|-------|-------|
| `local_date`, `local_time` | By the venue's clock. `local_time` is null when only the date is known, and is never filled in with midnight |
| `time_zone`, `starts_at`, `ends_at` | `starts_at` only when both the time and the zone are known. `ends_at` only when somebody published it |
| `status` | `scheduled`, `postponed` (no new date yet; `local_date` is the old one) or `cancelled` |
| `revision` | Goes up by one when the date, time, end or status changes |
| `source_status` | The source's own word. Ticketmaster's `offsale` can mean not yet on sale, sold out or over, so it is never read as sold out |
| `ticket_url` | The official page for this one performance |

Rows more than a week old go in `prune/nightly`, unless a saved show or an announcement still points at them.

### Performance sale

`performance_sales` has a row for the public sale and for each presale of a performance, as the source announced them. `recordSales` (`packages/api/src/performance-sales.ts`) writes them. `sales.forShow` reads them.

| Field | Notes |
|-------|-------|
| `kind`, `name` | `public`, or `presale` with the source's name for it |
| `starts_at`, `ends_at` | `starts_at` is null while the source lists the sale without a usable time, such as one still to be announced. Neither is ever worked out |
| `revision` | Goes up by one when the start changes. Anything written about a sale has to remember its id and this: a later presale of the same name can take over the row |
| `moved_from`, `moved_at` | The time it was set for before, and when that changed. Not for a sale that only then got a time |
| `missing_since` | The first look that no longer listed it. Most have ended by then, so it isn't a cancelled sale |

`sale_reminders` has a row for each sale somebody wants to hear about: the show, the sale and `minutes_before` (15, 60 or 1440). It goes when either does. It has no `revision` on purpose: it follows the sale to a new time, and to a later presale of the same name. See [push notifications](push-notifications.md#sale-reminders).

### Schedule changes

Written only with `SCHEDULE_CHANGES=on` (`packages/api/src/schedule/`).

- `show_changes`: each time a saved show's date, time, venue or status was changed by its seller's listing, or by an email its owner forwarded and confirmed: what it was, what it became, when the source was asked and whether the free pass came back. The page shows the newest one until its owner presses "Got it" (`seen_at`). Editing a show by hand writes nothing here. It keeps the old venue's name too, because a venue nothing uses any more is deleted.
- `show_schedules`: one row per show for what the show itself has no column for: the start time and status a change gave it (`for_date` says for which date, so a date set by hand leaves them behind), the refund deadline, the two reminders, and the calendar entry's sequence.
- `calendar_feeds`: one private address per account. Revoking deletes the row, and the next address is another. `showbook_query` can't read it (on a restored server, see `operations.md` § "Restricting the endpoint").

A show is followed when it is the only performance of that listing on its day, or when its start time says which one it is. Festivals aren't followed, since a day pass and the festival are separate listings. `recordPerformance` changes the saved shows in the transaction that stores the performance, and an older answer than the one stored changes nothing. Watched shows it couldn't match are moved after it (`moveLeftBehind`), so that none is left on a date that has passed. An edit sends the date and venue the form was opened with, and keeps a change that arrived since. A performance that was postponed or cancelled before the switch was turned on is told once. One that had already moved isn't: nothing ties it to the saved show any more, so look for those by hand when switching on (shows with tickets whose listing has no performance on their date). An announcement stays past its date while a saved show from it is postponed, because the new date is found through it. A cancelled show gets `shows.ticket_status = 'cancelled'`, keeps its ticket details, and gives a free pass back once; a cancellation known only from an email doesn't, because nobody checked it. In the feed an entry keeps its UID, and its SEQUENCE goes up when it says something else.

### Notice

`show_notices` has a row for each piece of news for one person: a night added at a place, a run that goes on longer, a new show, or a followed artist on a support bill or a festival. `notices/find` writes them while `SHOW_ALERTS=on` ([how](push-notifications.md#news-about-what-somebody-follows)). `reasons` says what they follow that it is about, and `subject` is the act at the venue: one row per person for the same nights, however many follows it matches, and one more for each artist who joins the bill later (`performer_ids`). The words are made when it is read. It is deleted 30 days after its last night. `user_preferences.last_digest_day` is the day the last daily email was for, where its reader was.

`announcement_supports` notes when each support act was first on a bill, because the listing doesn't say. `notices/find` keeps it up also while `SHOW_ALERTS` is off. Those on a bill at the first look have no time and are never news.

## User

| Field | Type | Nullable | Notes |
|-------|------|----------|-------|
| `id` | uuid | no | PK |
| `google_id` | string | no | From Google OAuth. Unique |
| `email` | string | no | From Google OAuth |
| `display_name` | string | no | From Google profile, user can edit |
| `avatar_url` | string | yes | From Google profile |
| `created_at` | timestamp | no | |
| `approved` | boolean | no | Default true. An admin can turn it off; the account is then refused on its next request and does not count toward `SHOWBOOK_MAX_USERS` |
| `gmail_enabled` | boolean | no | Default true. Per-account switch for Gmail scan; an admin can turn it off. Turning it on is limited to `SHOWBOOK_GMAIL_MAX_USERS` accounts |
| `spotify_enabled` | boolean | no | Default false. Per-account switch for Spotify, set by an admin, limited to `SHOWBOOK_SPOTIFY_MAX_USERS` accounts |
| `spotify_on` | boolean | no | Default true. The user's own Spotify switch in Settings; Spotify needs this and `spotify_enabled` |
| `apple_music_on` | boolean | no | Default true. The user's own Apple Music switch. Off hides the service and keeps the connection |
| `apple_music_playlists_public` | boolean | no | Unused, to be dropped: new Apple Music playlists are always public |

Migration 0069 added the three flags and turned Spotify on for every
account that existed then. Design: `docs/GUARDRAILS.md` § "Gmail and Spotify
access". Migration 0072 added the two `_on` switches and the Apple Music
tables: `user_apple_music_tokens` (one sealed token and country per user),
`show_apple_music_playlists` and `user_apple_music_skipped_artists`.
Migration 0073 added `user_activity_days` (`user_id`, `day`), one row per user
per UTC day they used Showbook, for the active-user counts.
Migration 0074 added `apple_music_playlists_public` and
`show_apple_music_playlists.public_url`, the link of a playlist that is public.
Migration 0076 added `user_subscriptions`, one row per user, store
(`app_store` or `stripe`) and `sandbox` flag: `product_id`, `is_trial`,
`period_started_at`, `expires_at`, `payment_failed_at` (set by a failed
payment; never extends access; from migration 0078, and 0079 dropped the
`grace_until` it replaced), `reminded_for` (the payment whose reminder went out),
`will_renew` and `last_event_at`. Migration 0080 added `refunded_ids` (Stripe
subscriptions paid back in full, which never open the app again), `untold_since` (a change
RevenueCat still has to be told of) and `telling_until` (who is telling it), and 0081 `billed_in` (the billing address's country).
The table is empty while `BILLING_MODE` is off
(`docs/GUARDRAILS.md` § "Subscription").
Migration 0077 added `users.stripe_customer_id`, made by the first checkout,
`users.checkout_started_at` and `users.billing_checked_at` for the scheduled check,
`users.checkout_busy_until` while a payment page is being opened, and
`used_trials` (`identity_hash`, `used_at`), which has no link to an account and
outlives it. It also keeps who used a free show pass, hashed with another key.
Migration 0086 added `show_passes`, at most one row per account: the free pass
for one show (`show_id`, null once that show is deleted; `claimed_at`, null while
the pass can be used; `last_day`; `ticketed_at`; `restored_for`, the cancellation
that gave it back), and `show_pass_uses`, a fingerprint of each email or flyer it
had AI read. Both stay empty while plans are off (`docs/GUARDRAILS.md` § "Free,
Pass and Pro").
Migration 0087 added `push_devices` (one row per installed app, with the account
it is signed in to and Apple's address for it), `push_notifications` (one row per
piece of news for one account) and `push_deliveries` (one per notification and
phone): [push-notifications.md](push-notifications.md). Empty while push is off.

## Listed production and performance

`listed_productions` and `listed_performances` are what a venue's own website says, as read every night by `venues/read-listings`. With `VENUE_SHOWS=on` the same job copies them into `announcements` (with the production's id) and `performances` (`source_id` is the listed performance's id), which is what Discover reads. What was read points at no venue, artist or person. `shown_venue_id`, `shown_run_end` and `shown_performer_ids` of a production, and `shown_at` of a performance, say what of it was in Discover, which keeps a night from being announced again when Ticketmaster lists it later. A site that says only when a production runs fills `run_start`, `run_end`, `room` and `room_address` of the production and no performances; `missing_since` is then the production's own (migration 0099). `listing_reads` holds when each website was last read with no page failing, which the morning check and a venue's coverage card look at; its `venue_id` (empty while `VENUE_SHOWS` is off), `official_url` and `level` are for that card. [How they are read, and what the two ticket times mean](data-sources.md#venue-listings). Nothing prunes them.

---

## User Preferences

One row per user. All fields have defaults so the row can be sparse.

| Field | Type | Default | Notes |
|-------|------|---------|-------|
| `user_id` | FK → User | — | PK |
| `theme` | enum | `system` | `system` · `light` · `dark` |
| `compact_mode` | boolean | `false` | |
| `digest_frequency` | enum | `daily` | `daily` · `weekly` · `off` |
| `digest_time` | time | `08:00` | User-configurable. Time in user's local timezone |
| `email_notifications` | boolean | `true` | |
| `push_notifications` | boolean | `true` | |
| `quiet_start`, `quiet_end` | time | `22:00`, `08:00` | No notification makes a sound in between. Equal means no quiet hours |
| `time_zone` | string | null | Where their phone or browser last was. For quiet hours |
| `follow_alerts` | boolean | `true` | News about artists and venues they follow. Nothing sends it yet |
| `seen_artist_alerts` | boolean | `false` | The same for artists they have seen |
| `presale_programs` | text[] | `{}` | Names of presale programs they say they belong to |
| `show_day_reminder` | boolean | `true` | |

---

## User Regions

Defines geographic areas for the Discover region feed and its Region filter. A user can have multiple regions (e.g. home city + frequent travel destination).

| Field | Type | Nullable | Notes |
|-------|------|----------|-------|
| `id` | uuid | no | PK |
| `user_id` | FK → User | no | |
| `city_name` | string | no | Display label, e.g. "San Francisco" |
| `latitude` | float | no | Center point, from Google Places autocomplete or the phone's position. Rounded to two decimals (about 0.7 miles) by `preferences.addRegion`, so an exact position isn't stored. Rows from before 2026-12-30 may still hold one |
| `longitude` | float | no | Center point, rounded the same way |
| `radius_miles` | integer | no | |
| `active` | boolean | no | User can toggle off without deleting |

---

## Join / Relationship Tables

### user_venue_follows

| Field | Type | Notes |
|-------|------|-------|
| `user_id` | FK → User | |
| `venue_id` | FK → Venue | |
| `followed_at` | timestamp | |
| `active` | boolean | Default true. Which follows count on Free Logbook, as they chose; ignored with Pro and while plans are off. Read it through `activeFollowIds` (`packages/api/src/active-follows.ts`), never directly |

**Composite PK:** `(user_id, venue_id)`

### venue_listing_suggestions

An official page somebody noted for a venue. Only they see it, and nothing ever fetches it. One per person and venue, 50 per person (`suggestListing` in `packages/api/src/venue-coverage.ts`).

| Field | Type | Notes |
|-------|------|-------|
| `user_id` | FK → User | ON DELETE CASCADE |
| `venue_id` | FK → Venue | ON DELETE SET NULL |
| `venue_name` | text | As it was called then, for "Download your data" |
| `url` | text | https only |
| `created_at` | timestamp | |

### user_performer_follows

For the "tracked artist" feature in Discover.

| Field | Type | Notes |
|-------|------|-------|
| `user_id` | FK → User | |
| `performer_id` | FK → Performer | |
| `followed_at` | timestamp | |
| `active` | boolean | As above |

**Composite PK:** `(user_id, performer_id)`

### show_announcement_link

Connects a user's `watching` show to the Discover announcement it came from. When the show is auto-deleted (watching + date passed), this row is cascade-deleted.

| Field | Type | Notes |
|-------|------|-------|
| `show_id` | FK → Show | ON DELETE CASCADE |
| `announcement_id` | FK → Announcement | |

**Composite PK:** `(show_id, announcement_id)`
