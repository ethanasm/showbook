# Showbook — Data Sources

External APIs and data collection methods. For each source: what it provides, auth requirements, rate limits, and how we use it.

---

## Ticketmaster Discovery API

**Role:** Primary data source. Provides event listings (Discover feed), venue data, performer images, and event matching for the Add flow.

**Auth:** API key (free tier).
**Rate limits:** 5,000 calls/day, 5 requests/second.
**Base URL:** `https://app.ticketmaster.com/discovery/v2/`
**Docs:** https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/

### What we use

| Use case | Endpoint | Fields we extract | When called |
|----------|----------|-------------------|-------------|
| Discover feed — followed venues | `GET /events?venueId={id}&startDateTime=now&endDateTime=+12mo` | event name, date, on-sale date, genre, attractions | Ingestion job (every 6h) |
| Discover feed — near you | `GET /events?latlong={lat},{lng}&radius={mi}&unit=miles` | same | Ingestion job (every 6h) |
| Add flow — event search | `GET /events?keyword={headliner}&startDateTime={range}` | event ID, venue, date, attractions | On user action |
| Venue data | `GET /venues/{id}` | name, address, city, state, country, lat/lng | When creating/matching a Venue |
| Performer images | `GET /attractions/{id}` | images array (multiple resolutions) | When creating/matching a Performer |

### Example responses

**Event search** — `GET /events?keyword=Radiohead&size=1`

```json
{
  "_embedded": {
    "events": [
      {
        "name": "Radiohead",
        "type": "event",
        "id": "vvG1fZ9pBkd2Kp",
        "url": "https://www.ticketmaster.com/radiohead-new-york-new-york/event/...",
        "dates": {
          "start": {
            "localDate": "2025-11-20",
            "localTime": "19:30:00",
            "dateTime": "2025-11-21T00:30:00Z"
          },
          "status": { "code": "onsale" }
        },
        "sales": {
          "public": {
            "startDateTime": "2025-09-15T14:00:00Z",
            "endDateTime": "2025-11-20T23:30:00Z"
          }
        },
        "classifications": [
          {
            "primary": true,
            "segment": { "id": "KZFzniwnSyZfZ7v7nJ", "name": "Music" },
            "genre": { "id": "KnvZfZ7vAeA", "name": "Rock" },
            "subGenre": { "id": "KZazBEonSMnZfZ7v67d", "name": "Art Rock" }
          }
        ],
        "_embedded": {
          "venues": [
            {
              "name": "Madison Square Garden",
              "type": "venue",
              "id": "KovZpZA7AAEA",
              "postalCode": "10001",
              "timezone": "America/New_York",
              "city": { "name": "New York" },
              "state": { "name": "New York", "stateCode": "NY" },
              "country": { "name": "United States Of America", "countryCode": "US" },
              "location": { "longitude": "-73.99336890", "latitude": "40.75050930" }
            }
          ],
          "attractions": [
            {
              "name": "Radiohead",
              "id": "K8vZ91713wV",
              "classifications": [
                { "primary": true, "segment": { "name": "Music" }, "genre": { "name": "Rock" } }
              ]
            }
          ]
        }
      }
    ]
  },
  "page": { "size": 1, "totalElements": 5, "totalPages": 5, "number": 0 }
}
```

**Attraction (performer) lookup** — `GET /attractions?keyword=Radiohead` *(actual live response, trimmed)*

```json
{
  "_embedded": {
    "attractions": [
      {
        "name": "Radiohead",
        "type": "attraction",
        "id": "K8vZ91713wV",
        "url": "https://www.ticketmaster.com/radiohead-tickets/artist/763468",
        "externalLinks": {
          "musicbrainz": [
            { "id": "a74b1b7f-71a5-4011-9441-d0b5e4122711" }
          ],
          "spotify": [
            { "url": "https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb" }
          ]
        },
        "images": [
          {
            "ratio": "3_2",
            "url": "https://s1.ticketm.net/dam/a/f11/079ed87a-f08c-4b72-9d92-9342a23a3f11_270071_ARTIST_PAGE_3_2.jpg",
            "width": 305,
            "height": 203,
            "fallback": false
          },
          {
            "ratio": "16_9",
            "url": "https://s1.ticketm.net/dam/a/f11/079ed87a-f08c-4b72-9d92-9342a23a3f11_270071_TABLET_LANDSCAPE_LARGE_16_9.jpg",
            "width": 2048,
            "height": 1152,
            "fallback": false
          },
          {
            "ratio": "3_2",
            "url": "https://s1.ticketm.net/dam/a/f11/079ed87a-f08c-4b72-9d92-9342a23a3f11_270071_RETINA_PORTRAIT_3_2.jpg",
            "width": 640,
            "height": 427,
            "fallback": false
          }
        ],
        "classifications": [
          {
            "primary": true,
            "segment": { "id": "KZFzniwnSyZfZ7v7nJ", "name": "Music" },
            "genre": { "id": "KnvZfZ7vAeA", "name": "Rock" },
            "subGenre": { "id": "KZazBEonSMnZfZ7v67d", "name": "Art Rock" },
            "type": { "id": "KZAyXgnZfZ7v7nI", "name": "Undefined" },
            "subType": { "id": "KZFzBErXgnZfZ7v7lJ", "name": "Undefined" }
          }
        ],
        "upcomingEvents": { "ticketmaster": 5, "_total": 5 }
      }
    ]
  }
}
```

Note: `externalLinks.musicbrainz[0].id` gives us `a74b1b7f-71a5-4011-9441-d0b5e4122711` — this is the MBID we pass to setlist.fm. No separate artist search needed.

**Venue lookup** — `GET /venues/KovZpZA7AAEA` *(from TM docs)*

```json
{
  "name": "Madison Square Garden",
  "type": "venue",
  "id": "KovZpZA7AAEA",
  "postalCode": "10001",
  "timezone": "America/New_York",
  "city": { "name": "New York" },
  "state": { "name": "New York", "stateCode": "NY" },
  "country": { "name": "United States Of America", "countryCode": "US" },
  "location": { "longitude": "-73.99336890", "latitude": "40.75050930" }
}
```

**Attraction with fallback images** — generic placeholder (tribute band "Just Radiohead"):

```json
{
  "name": "Just Radiohead",
  "id": "K8vZ917q7yf",
  "images": [
    {
      "ratio": "16_9",
      "url": "https://s1.ticketm.net/dam/c/fbc/b293c0ad-c904-4215-bc59-8d7f2414dfbc_106141_RETINA_LANDSCAPE_16_9.jpg",
      "width": 1136,
      "height": 639,
      "fallback": true
    }
  ],
  "classifications": [
    {
      "primary": true,
      "segment": { "name": "Music" },
      "genre": { "name": "Rock" },
      "subType": { "name": "Tribute Band" }
    }
  ]
}
```

All images have `fallback: true` — do NOT store these. Note the URL path `/dam/c/` (category placeholder) vs `/dam/a/` (actual artist).

### Ticket sale times

Every event carries its public sale and its presales under `sales`, in the same answer the ingest already asks for. `readTmListing` (`packages/api/src/ticketmaster.ts`) reads them and `packages/jobs/src/collect-ticket-sales.ts` stores them after each ingest, in [`performances` and `performance_sales`](schema.md#performance-sale). That makes no call of its own. `TICKET_SALES=off` stops the collecting. The page of a watched show names the times when `SHOW_ALERTS=on`.

- `startTBD` means the time is still to be announced. The time beside it is a placeholder (1900) and is dropped, and so is one more than three years before the show, or from midnight after the show's day on the venue's clock (Ticketmaster sends 9999-12-30 too). When neither the answer nor the venue has a time zone, the day lasts until it is over everywhere. While the show's own date isn't settled, the limit is three years from now. The sale is kept without a time.
- A postponed show can carry a placeholder date. The performance keeps the date it had until Ticketmaster names a new one.
- Only events that become an announcement are stored. A run's announcement doesn't name its nights' events, so the ingest remembers which run each belongs to.
- The nightly ingest stores at its end. An answer older than what is stored is left out.
- An answer without `sales` says nothing, so what was stored stays.
- Sales have no id. The same name and start is the same sale; after those, the same name is that sale at another time.
- Each VIP package or ticket tier is an event of its own, so one night can have several performances with the same announcement, date and time. Group by those three before telling anyone about a sale.

### Just announced

One question returns at most 1,000 events, and a big city has more in a year, so
a new show can stay out of the answer for months. The nightly run first asks each
area for events whose general sale opened in the last 7 days or is still ahead
(`onsaleStartDateTime`, up to 24 months out), then asks the usual question. A show
more than 12 months out stops being looked at a week after its sale opens, until it
is 12 months away, so a cancellation in between is missed until then. An
act's `upcomingEvents._total` is kept as `performers.upcoming_events`, which the
daily email uses as its size.

### Kind inference from TM classification

TM returns `classifications[].segment.name` and `classifications[].genre.name`:

| TM segment | TM genre | Showbook kind | Confidence |
|------------|----------|---------------|------------|
| Music | *(any)* | `concert` | High — default for music events |
| Arts & Theatre | Musical, Theatre | `theatre` | Medium — catches Broadway + regional theatre |
| Arts & Theatre | Comedy | `comedy` | Medium |
| Music | *(any)* + event name contains "festival" or "fest" | `festival` | Medium — also check `subGenre` |

User always confirms kind. These are suggestions, not final.

### TM venue data → Venue entity mapping

| TM field | Venue field |
|----------|------------|
| `id` | `ticketmaster_venue_id` |
| `name` | `name` |
| `city.name` | `city` |
| `state.name` | `state_region` |
| `country.name` | `country` |
| `location.latitude` | `latitude` |
| `location.longitude` | `longitude` |
| `address.line1` | *(not stored — we don't have an address field. Add if needed?)* |

**Note:** TM doesn't provide `neighborhood`. This stays null unless the user fills it in.

### TM attraction data → Performer entity mapping

| TM field | Performer field |
|----------|----------------|
| `id` | `ticketmaster_attraction_id` |
| `name` | `name` |
| `images[]` | `image_url` — see image selection rules below |
| `externalLinks.musicbrainz[0].id` | `setlistfm_mbid` — TM provides MusicBrainz IDs for many artists. When present, store it directly on the Performer. This **skips the setlist.fm artist search** — we already have the MBID needed to fetch setlists. |

### TM image selection

TM returns an `images[]` array with multiple sizes and ratios. Each image has a `fallback` boolean:
- `fallback: false` — a real artist/event photo. Use these.
- `fallback: true` — a generic category placeholder (e.g., a stock "Music" image). **Do not store these** as the Performer's `image_url`. Treat as no image; fall back to generated gradient in the UI.

When `fallback: false` images exist, pick the best one:
1. Prefer `ratio: "3_2"` for performer profile images
2. Pick the largest available width (typically `RETINA_PORTRAIT_3_2` at 640×427 or `TABLET_LANDSCAPE_3_2` at 1024×683)
3. URLs are public CDN links on `s1.ticketm.net` — no auth, no expiration

### Limitations

- Coverage skews toward Live Nation / Ticketmaster-affiliated venues. Independent venues, small comedy clubs, and regional theatres are often missing.
- Comedy and festival coverage is weaker than concerts.
- Genre classification is coarse — edge cases will misclassify.
- No setlist data.
- `on_sale_status` is a snapshot at query time. We ingest it once and display it statically (no polling).

---

## setlist.fm API

**Role:** Secondary source. The only structured source for setlists — what songs were actually played at a specific concert.

**Auth:** API key (free, requires registration at https://api.setlist.fm).
**Rate limits:** Not officially documented. ~2 requests/second appears safe.
**Base URL:** `https://api.setlist.fm/rest/1.0/`
**Docs:** https://api.setlist.fm/docs/1.0/

### What we use

| Use case | Endpoint | Fields we extract | When called |
|----------|----------|-------------------|-------------|
| Setlist enrichment | `GET /search/setlists?artistMbid={mbid}&date={dd-MM-yyyy}` | songs[], tour name | After a concert's date passes |
| Artist MBID lookup | `GET /search/artists?artistName={name}` | MBID (MusicBrainz ID) | When creating a Performer from user input |

### Setlist response → Show fields

| setlist.fm field | Show field |
|------------------|-----------|
| `sets.set[].song[].name` | `setlist` (flattened, ordered) |
| `tour.name` | `tour_name` |

### Matching strategy

1. **Check if the Performer already has a `setlistfm_mbid`** — if the Performer was created from a TM attraction, TM often provides the MusicBrainz ID in `externalLinks.musicbrainz`. If present, skip step 2.
2. If no MBID: search setlist.fm `/search/artists?artistName={name}`. If multiple results, pick the one with the highest `tmScore` (relevance) or show candidates. Store `setlistfm_mbid` on the Performer record.
3. After show date passes → search `/search/setlists?artistMbid={mbid}&date={date}`
4. Exact date match → extract setlist. No match → retry (see `pipelines.md` for retry schedule)

**Date format:** setlist.fm uses `dd-MM-yyyy` (e.g., `15-06-2024`), NOT ISO 8601. The client must convert dates before querying.

**Auth:** `x-api-key` header (not query parameter). `Accept: application/json` header required for JSON responses (default is XML).

### Example responses

**Artist search** — `GET /search/artists?artistName=Radiohead`

Headers: `x-api-key: {key}`, `Accept: application/json`

```json
{
  "artist": [
    {
      "mbid": "a74b1b7f-71a5-4011-9441-d0b5e4122711",
      "name": "Radiohead",
      "sortName": "Radiohead",
      "disambiguation": "",
      "url": "https://www.setlist.fm/setlists/radiohead-bd6bd12.html"
    },
    {
      "mbid": "some-other-mbid",
      "name": "Radiohead Tribute",
      "sortName": "Radiohead Tribute",
      "disambiguation": "tribute band",
      "url": "..."
    }
  ],
  "total": 5,
  "page": 1,
  "itemsPerPage": 20
}
```

Pick the first result (or match by name). Store `mbid` as `setlistfm_mbid` on the Performer.

**Setlist search** — `GET /search/setlists?artistMbid=a74b1b7f-71a5-4011-9441-d0b5e4122711&date=23-08-2024`

Note: date must be `dd-MM-yyyy` format.

```json
{
  "setlist": [
    {
      "id": "63de4613",
      "eventDate": "23-08-2024",
      "artist": {
        "mbid": "a74b1b7f-71a5-4011-9441-d0b5e4122711",
        "name": "Radiohead"
      },
      "venue": {
        "id": "6bd6ca6e",
        "name": "Madison Square Garden",
        "city": {
          "id": "5128581",
          "name": "New York",
          "state": "New York",
          "stateCode": "NY",
          "coords": { "lat": 40.7127837, "long": -74.0059413 },
          "country": { "code": "US", "name": "United States" }
        }
      },
      "tour": {
        "name": "In Rainbows World Tour"
      },
      "sets": {
        "set": [
          {
            "song": [
              { "name": "15 Step" },
              { "name": "There, There" },
              { "name": "All I Need" },
              { "name": "Nude" },
              { "name": "Airbag" },
              { "name": "Weird Fishes/Arpeggi" },
              { "name": "The National Anthem" },
              { "name": "Faust Arp" },
              { "name": "No Surprises" },
              { "name": "Jigsaw Falling Into Place" },
              { "name": "Climbing Up the Walls" },
              { "name": "Exit Music (For a Film)" },
              { "name": "Bodysnatchers" },
              { "name": "Idioteque" }
            ]
          },
          {
            "encore": 1,
            "song": [
              { "name": "House of Cards" },
              { "name": "Reckoner" },
              { "name": "Everything in Its Right Place" }
            ]
          },
          {
            "encore": 2,
            "song": [
              { "name": "Videotape" }
            ]
          }
        ]
      },
      "url": "https://www.setlist.fm/setlist/radiohead/2024/madison-square-garden-new-york-ny-63de4613.html"
    }
  ],
  "total": 1,
  "page": 1,
  "itemsPerPage": 20
}
```

**Parsing logic:**
- Flatten all `sets.set[].song[].name` in order → `["15 Step", "There, There", ..., "Videotape"]`
- Extract `tour.name` → `"In Rainbows World Tour"` → store as `tour_name`
- Sets with `encore` field are encore sets — songs are still flattened into the same array (the `encore` field exists but we don't store it separately since we removed it from the schema)

### Limitations

- **Concert only.** No theatre, comedy, or festival data.
- **Crowd-sourced.** Coverage varies wildly. Mainstream acts (Radiohead, Taylor Swift) have near-complete data. Niche acts may have nothing.
- **Delayed.** Setlists appear hours to weeks after a show. The enrichment pipeline must retry.
- **Tour name is post-hoc.** It's on the setlist, not the event. We get it only after the show, not before.

---

## Manual Entry + LLM Extraction

**Role:** Fallback for everything the APIs can't provide. Primary source for comedy shows and theatre cast.

### Theater cast — LLM extraction from playbill photos

When a user has a physical playbill (the printed program you get at a theatre show), they can photograph it and we extract the cast.

**Flow:**
1. User uploads photo(s) of the playbill's cast page
2. Send image to LLM (vision-capable model) with prompt:
   ```
   Extract the cast list from this playbill photo.
   Return a JSON array of objects: [{"actor": "name", "role": "character name"}]
   Only include the principal cast. Skip ensemble/swing listings.
   ```
3. Parse LLM response → create Performer records (name-only, no external IDs) → create `show_performers` rows with `role=cast` and `character_name`
4. Show user the extracted cast for confirmation/editing before saving

**Why LLM and not OCR?** Playbills have complex layouts — columns, decorative fonts, headers mixed with names. Traditional OCR gets the text but can't reliably separate actor names from role names from section headers. A vision LLM handles the layout interpretation.

### LLM example requests and responses

**Chat-mode Add — text parsing** (model: `openai/gpt-oss-120b`, `reasoning_effort: 'low'`)

Request:
```json
{
  "model": "openai/gpt-oss-120b",
  "messages": [
    {
      "role": "system",
      "content": "You are a structured data extractor for a show tracking app. Extract show details from the user's free-text input. Return ONLY a JSON object with these fields: headliner (string), venue_hint (string or null), date_hint (string or null), seat_hint (string or null), kind_hint (one of: concert, theatre, comedy, festival, or null). If a field cannot be determined, set it to null."
    },
    {
      "role": "user",
      "content": "I saw Wicked at the Gershwin last Tuesday, row F"
    }
  ],
  "response_format": { "type": "json_object" }
}
```

Response:
```json
{
  "choices": [
    {
      "message": {
        "role": "assistant",
        "content": "{\"headliner\": \"Wicked\", \"venue_hint\": \"Gershwin\", \"date_hint\": \"last Tuesday\", \"seat_hint\": \"row F\", \"kind_hint\": \"theatre\"}"
      }
    }
  ]
}
```

Parse `choices[0].message.content` as JSON → feed into enrichment pipeline.

**Playbill cast extraction — vision** (model: `qwen/qwen3.8-27b`)

Request:
```json
{
  "model": "qwen/qwen3.8-27b",
  "messages": [
    {
      "role": "user",
      "content": [
        {
          "type": "image_url",
          "image_url": {
            "url": "data:image/jpeg;base64,/9j/4AAQSkZJRg..."
          }
        },
        {
          "type": "text",
          "text": "Extract the principal cast list from this playbill photo. Return ONLY a JSON array of objects with 'actor' and 'role' fields. Skip ensemble, swing, and understudy listings. Example: [{\"actor\": \"Cynthia Erivo\", \"role\": \"Elphaba\"}]"
        }
      ]
    }
  ],
  "response_format": { "type": "json_object" }
}
```

Response:
```json
{
  "choices": [
    {
      "message": {
        "role": "assistant",
        "content": "[{\"actor\": \"Cynthia Erivo\", \"role\": \"Elphaba\"}, {\"actor\": \"Kristin Chenoweth\", \"role\": \"Glinda\"}, {\"actor\": \"Peter Scolari\", \"role\": \"The Wizard\"}, {\"actor\": \"Jye Frasca\", \"role\": \"Fiyero\"}]"
      }
    }
  ]
}
```

Parse `choices[0].message.content` as JSON array → show to user for confirmation → create Performer records with `role=cast` and `character_name`.

### Comedy shows

No good structured source exists for comedy. Everything is manual:
- **Headliner/support:** User enters or matched from TM if the show is listed
- **Tour name:** User enters (e.g. "Happiness Begins Tour")
- **Material notes:** User enters free-text (e.g. "new hour, mostly crowd work")

### Regional theatre / non-TM venues

For venues not on Ticketmaster, the `scrape_config` field on Venue stores a reference URL and notes. The operator sets it on the venue page (`venues.saveScrapeConfig`, admin only): the address of the venue's calendar page and how often to check it.

`packages/scrapers` fetches the page (plain HTTP, robots.txt respected, no browser), reduces it to text with links and image descriptions kept, and has Groq list the events. Each event must quote the page, and its link must be on the page. Results become `announcements` with `source: 'scraped'`. A run keeps its first and last night with `performance_dates` null, because these pages give a range and not the nights in it. A long page is sent to the model in parts of about 10,000 characters, up to 100,000 in all.

Any address can be entered. Not every site can be read: some block automated readers (HTTP 403 or 429, or a visitor check), some disallow them in robots.txt, and some fetch their shows with JavaScript after the page loads, which needs a browser. The venue page says which it was. Showbook doesn't try to get around a block.

### Venue listings

A second reader, for venues' own websites. It uses no AI. Each site in `sources.ts` is read in one of three ways:

| Site | How | What it gives |
|---|---|---|
| Berkeley Playhouse | a page for each production, as described below | every performance |
| San Francisco Playhouse (`site: 'runs'`) | a page for each production of this season and the next | the first and last day, the stage, and its street |
| The Independent (`site: 'ticketweb'`) | one page with every night | every night, its bill and whether it is sold out |

The last two are pilots. They are read, and shown, only where `VENUE_PILOT` names them (`VENUE_PILOT=sf-playhouse,the-independent`). Taken out of it, their shows leave Discover at the next nightly run.

**San Francisco Playhouse** gives the exact performances only in a ticket shop that needs a browser. A run is stored with `run_start` and `run_end` and no performances, and shown that way: nobody is offered a night that the site doesn't name, and somebody who has a ticket types its date. A production on another stage keeps that stage's street (`room_address`), which is then where Directions lead. A page without dates we can read counts as failed, so the venue's card says when it was last read well.

**The Independent** gives a weekday and a day without a year ("Sun 1.17"). The weekday decides the year, and a date that fits none counts as failed. A night that moved to another venue is taken out, and a pass for several nights is no show. The artist and the support acts are linked to artists we already have under exactly that name, never created. A night that Ticketmaster lists there on the same day at the same time is left out, whatever it is called. One night has one performance, so saving it asks nothing.

For a site with schema.org events, `packages/scrapers/src/listings` follows the links from a venue's list of productions (15 at most) and reads the schema.org events on each page, which carry every start time, the room and the status.

Where the page has a "Venture Event Manager" calendar, it also asks for that calendar, as the page's own script does. Only the calendar has the site's id for each performance and its ticket link.

Results go to `listed_productions` and `listed_performances`. With `VENUE_SHOWS=on` (off unless set), `publishListings` in `packages/jobs` then makes one announcement of each production, from what is stored:

- The announcement has the production's id and is filed under its next performance day, never an opening night that has passed. A run without performances is filed from its first day, like Ticketmaster's.
- A production that Ticketmaster lists at the venue for the same dates is left out, or taken out at the next nightly run if Ticketmaster lists it later. Shows saved from it then belong to Ticketmaster's row.
- One whose remaining performances are all called off is taken out.
- When a row that was taken out comes back, it finds the shows people saved from it again, by performance, or by title and place for one without a date.
- Once a performance has been in Discover its changes are still copied after its row is taken out, so a saved show learns that its night was put off or cancelled.
- A production that disappears from the site keeps its last known dates, because we may have misread the page.
- Saving one asks which performance. The saved show points at that performance, so a 7 PM on a day that also has a 1 PM stays a 7 PM. "Watch without a date" saves the run with no date.
- Someone who already has tickets is not moved to another performance. "I have tickets" still asks for the day only.
- A performance the site moves does not yet change the date of a show someone saved.
- The same goes for a night a club moves to another venue ("moved to" a day or date is still here): it leaves Discover, a saved show keeps the old place and date, and nobody is told yet.
- A run the site extends doesn't send an "extension" notice; the new last day just shows.
- A saved show remembers the production it came from (`shows.listed_production_id`), so it keeps its stage when the listing leaves Discover and is found again when it returns.
- A night that Ticketmaster lists after the venue's own site had it in Discover isn't news a second time for who could know of it: the venue's followers, and those of an artist the site's listing was linked to. It is the same night with the same title that day or inside that run, or for a concert at the same time whatever its title. So a second start time Ticketmaster adds on a known day isn't announced either.

**When tickets open:**

- `sale_starts_at` is a date the site published (`availabilityStarts` or `validFrom` of an offer). It stays empty when there is none, and is never worked out.
- `tickets_seen_at` is the first nightly read that found tickets for sale, or sold out.
- `not_on_sale_at` is the last read before that which found them not for sale yet. Tickets opened between the two. When it is empty, no read ever said so: they may have been on sale all along, so an alert must not call it news.
- Berkeley Playhouse publishes no sale dates, so there only the second one is ever filled.

A performance that disappears from the site keeps its row and its status, and gets `missing_since`. When more than half of them go at once, the run logs a warning, because the site has probably changed and we misread it.

---

## Google APIs

### Google OAuth

**Role:** Authentication. Only auth method.
**What we get:** `google_id`, `email`, `display_name`, `avatar_url`

### Google Places API (New)

**Role:** Venue search-as-you-type on Add a show and Discover, the venue's place ID / coordinates / photo, and region setup (type a city, take its center point). Also the geocoder for venues that arrive without coordinates: `geocodeVenue` asks Places first and falls back to Nominatim (free) when Places has no answer or the caller is out of Places budget. The Geocoding API itself is not used.

**Auth:** API key (`GOOGLE_PLACES_API_KEY`). Paid, list prices as of 2026-12-12:

| Call | SKU | Price |
|------|-----|-------|
| Autocomplete request | Autocomplete Requests | $2.83 / 1,000 |
| Place details, mask `location,addressComponents,photos` | Place Details Essentials | $5 / 1,000 |
| Place details, mask `photos` | Essentials IDs Only | free |
| Photo media | Place Details Photos | $7 / 1,000 |

**Rules** (enforced in `packages/api/src/google-places.ts`, `venue-places.ts` and `spend.ts`; the full design is in [`docs/GUARDRAILS.md`](../GUARDRAILS.md)):

- Every paid call is charged at list price to the calling user's daily meter before it is made, and counted against that user's Places sub-cap. Over either, the call is refused.
- The details mask is Essentials only. `displayName` is a Pro field ($17 / 1,000 for the whole call); the venue's name comes from the autocomplete suggestion instead.
- Autocomplete requests carry a session token, and the details call that ends the session carries the same one.
- A venue that already has a place ID and coordinates is never looked up again. Any lookup, hit or miss, stands for 30 days (`venues.places_lookup_at`).
- Google's caching terms: place IDs are kept indefinitely; coordinates from Places are dated (`venues.google_coords_at`) and re-fetched by the nightly venue job before they are 30 days old.

---

## Source → Field Matrix

Which source fills which field on Show:

| Field | User input | Ticketmaster | setlist.fm | LLM extraction | Notes |
|-------|:---:|:---:|:---:|:---:|-------|
| `kind` | ✅ primary | suggests | — | — | User always confirms |
| `headliners` | ✅ primary | ✅ match Performers | ✅ match Performers | — | |
| `support` | fallback | ✅ | ✅ | — | |
| `cast` | fallback | — | — | ✅ from playbill photo | Theater only |
| `venue_id` | picks from list | ✅ creates/matches Venue | — | — | |
| `date` | ✅ primary | ✅ confirm | ✅ confirm | — | |
| `end_date` | ✅ only source | — | — | — | Festivals only |
| `seat` | ✅ only source | — | — | — | |
| `price_paid` | ✅ only source | — | — | — | |
| `tour_name` | fallback | — | ✅ only structured source | — | Post-show only |
| `setlist` | — | — | ✅ only source | — | Concert only, post-show |
| `photos` | ✅ only source | — | — | — | Stored in Cloudflare R2 |
| `cover_image` | — | ✅ via Performer `image_url` | — | — | Fallback: generated gradient |
