# App Store listing copy

Store listing copy for the first Showbook submission (App Store Connect +
Google Play Console). Companion to
[`mobile-deployment.md`](mobile-deployment.md) — that doc covers the build /
submit mechanics and the first-submission checklist; this one is the copy you
paste into the store consoles. Field character limits are noted inline; the
"Verify limits" section at the bottom has a one-liner to re-check counts after
edits.

Scope notes (keep the copy honest):

- **No push-notification claims.** Server-side delivery isn't
  wired yet and no screen offers it (tracked in the knowledge vault
  backlog, `brain/projects/showbook/plans/planned-improvements.md`).
  Announcements are surfaced in the Discover feed and the daily email digest
  only — the copy says exactly that.
- **No social claims.** Showbook is deliberately personal — no friend graph,
  no sharing feed (decision history in `decisions.md`).
- **Never mention or show Spotify** in the listing, screenshots or demo. It
  stays on for five accounts only (Spotify's limit). App Review still has to
  be told, because Apple bans undocumented features (guidelines 2.3.1 and
  2.5.19), so the review note names it. The store privacy answers count its
  data too.
- **Don't submit to Apple before the iPhone app has the "Sign in with Apple"
  button.** The description and the review note both mention it, and the button
  ships in a build of its own, after 0.9.0.
- **Apple Music: connecting it and making playlists only.** Both work with a
  real account from the iPhone app (2026-12-29). Say that it needs a
  subscription. Don't claim that it opens the playlist (new ones are public
  and should open directly, but that is untried with a real account), or anything about importing artists. Leave it out of
  Google Play until someone has connected on Android.
- Say only what a new account can do in the phone app. Website only, so not
  listed: adding to a calendar, data export.

---

## Apple App Store

### Name — limit 30 chars

```
Showbook
```

### Subtitle — limit 30 chars

```
Your live show logbook
```

Alternates (all ≤30):

- `Concerts, theatre & setlists`
- `Log shows. Predict setlists.`

### Promotional text — limit 170 chars

(Editable without a new binary — use it for seasonal angles later.)

```
Log every concert, play, and comedy night. See the likely setlist before the show, keep your photos after it, and catch new dates from artists you follow.
```

### Description — limit 4,000 chars

```
Every show you've ever seen, in one place — and every show you're about to see, never missed.

Showbook is a personal logbook for live entertainment: concerts, theatre, comedy, and festivals. Log the nights you'll never forget, relive them through setlists and photos, and discover what's coming next from the artists and venues you love.

ADD SHOWS WITHOUT THE BUSYWORK
• Just type it — "Phoebe Bridgers at the Greek on 8/15" becomes a complete entry, enriched with the venue, lineup, and tour
• Snap a festival poster and Showbook reads the lineup for you
• Import tickets from Apple Wallet passes, PDF playbills, and email confirmations

RELIVE EVERY NIGHT
• Setlists: import what was actually played, or compose your own — song order, encores and all
• Photos and videos attached to each show, with performers tagged in them
• Seats, ticket prices, who you went with, and the notes you'll want in ten years
• Theatre casts with roles, comedy bills, full festival lineups

KNOW THE SETLIST BEFORE DOORS
• Predicted setlists for upcoming concerts, built from each artist's recent tour history, with a confidence score
• Spot rare catches, songs you're hearing for the first time, and how many times you've heard a song live
• Turn a setlist into an Apple Music playlist, before the show or after it (needs an Apple Music subscription)

NEVER MISS AN ANNOUNCEMENT
• Follow artists, venues, and your home region
• A Discover feed of newly announced shows that match, with direct ticket links
• An optional daily email digest of what's coming up and what just went on sale

YOUR HISTORY, MAPPED AND MEASURED
• A map of every venue you've set foot in, clustered as you zoom
• Timeline and calendar views of your entire show history
• Stats: shows by month, top artists, top venues, spend, and your mix of concerts, theatre and comedy
• Artist and venue pages that tell the story of your history with them

BUILT FOR REAL LIFE
• Works offline — your whole logbook is on your device, and anything you add syncs when you're back online
• Light and dark themes, phone and tablet layouts
• Sign in with Apple or Google
• Look around first: the demo needs no account

Showbook is personal. No followers, no feeds, no algorithm — just every show you've seen and every show you're chasing.

Screenshot photo credits: github.com/ethanasm/showbook/blob/main/docs/screenshots/CREDITS.md
```

### Keywords — limit 100 chars

(Comma-separated, no spaces after commas; don't include "showbook" — the app
name is already indexed — and no third-party brand names.)

```
concert,setlist,gig,live music,theatre,comedy,festival,tracker,tickets,venue,diary,logbook
```

### Support / marketing URLs

- Support URL: the prod web origin's `/account-deletion` page links and
  `LEGAL_CONTACT_EMAIL` cover support; point this at the prod web origin.
- Support email, wherever a store form asks for one: `showbook@ethanasm.me`
  (also production's `LEGAL_CONTACT_EMAIL`).
- Privacy Policy URL: prod `/privacy` (required; must be live before review —
  see the checklist in `mobile-deployment.md`).

---

### Notes for App Review

```
No account is needed. On the first screen, tap "Try the demo" to open a sample account with past and upcoming shows, setlists, followed artists and venues, and the map. The demo is shared and read-only, so saving changes shows a message instead. To test adding a show, sign in with Apple or Google; accounts are free and open immediately.

To delete an account: tap the person icon on Home, then Delete account.

One optional feature is on for only a few accounts: connecting Spotify, to follow artists from it and make playlists. Spotify limits our app to five users, so it is off for every other account, including the demo, and its screens don't appear there. We can switch it on for an account you use to review it.
```

---

## Google Play

### App name — limit 30 chars

```
Showbook
```

### Short description — limit 80 chars

```
Track concerts, theatre & comedy. Predict setlists. Never miss a show.
```

### Full description — limit 4,000 chars

Reuse the App Store description verbatim, with one substitution: in the
"ADD SHOWS WITHOUT THE BUSYWORK" section, drop "Apple Wallet passes, " from
the import bullet (the `.pkpass` share-sheet flow is iOS-only), leaving:

```
• Import tickets from PDF playbills and email confirmations
```

Also change "Sign in with Apple or Google" to "Sign in with Google": the Apple
button is on iPhone, iPad and the website only. And drop the Apple Music
playlist bullet, which hasn't been tried on Android with a real account.

### App access

Paste the review note above, without its mention of signing in with Apple.

---

## Screenshots and artwork

`pnpm screenshots:store` writes all of them to `/tmp/showbook-store`: six each
for iPhone (1206 × 2622), iPad (2752 × 2064) and Android (1080 × 1920, also
usable as Play's 7 and 10 inch tablet shots), plus Play's 1024 × 500 feature
graphic and 512 × 512 icon. The artist photos in them are Creative Commons
files, so both descriptions end with a credits link.

---

## Verify limits

After editing any field, re-check the counts (Apple counts characters, not
bytes; these fields are ASCII apart from the bullets/em-dashes, which still
count as one character each):

```bash
node -e 's=require("fs").readFileSync(0,"utf8").trim();console.log([...s].length)' <<'EOF'
<paste field text here>
EOF
```

Limits: name/subtitle 30 · promotional text 170 · description 4,000 ·
keywords 100 · Play short description 80.
