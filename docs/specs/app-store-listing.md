# App Store listing copy

What to paste into App Store Connect for Showbook's first release, version
1.0.0, sold in the United States only. The build and submit steps are in
[`mobile-deployment.md`](mobile-deployment.md). Field limits are beside each
field, and the last section re-checks them after an edit.

Apple's rules behind this text were read on December 30, 2026:
[App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/),
[auto-renewable subscriptions](https://developer.apple.com/app-store/subscriptions/),
[information for a complete review](https://developer.apple.com/help/app-review/before-submitting-for-review/complete-review)
and [age ratings](https://developer.apple.com/help/app-store-connect/reference/age-ratings).

Rules for editing it:

- **Say that a subscription is needed.** The description has to make that clear
  (2.3.2) and link to the terms and the privacy policy. Prices go in the
  description only, never in the name, subtitle or screenshots (2.3.7).
- **The prices are typed here and set in App Store Connect.** Change both together.
- **Never name or show a music service** in the listing or the screenshots.
  The review note does name them, because Apple bans undocumented features
  (2.3.1 and 2.5.19).
- **No other phone system** in the listing (2.3.10).
- **No push alerts.** The server can't send them. New shows appear in Discover
  and in the daily email.
- **Only what a new subscriber can do in the iPhone and iPad app.** On the website
  only, so not listed: PDF tickets, setlist.fm history import.

---

## Listing

### Name (30 characters)

```
Showbook
```

### Subtitle (30 characters)

```
Your live show logbook
```

### Promotional text (170 characters)

Can be changed without a new build.

```
Log every concert, play and comedy night. See the likely setlist before the show and keep your photos after it. Free for 14 days, then a subscription.
```

### Description (4,000 characters)

```
Showbook is a personal logbook for live shows: concerts, theatre, comedy and festivals. Keep every show you've seen, plan the ones coming up, and find out when the artists and venues you follow announce something new.

Showbook needs a subscription, and new subscribers get 14 days free. To look around first, tap "Try the demo". It needs no account.

ADD SHOWS QUICKLY
• Type it: "Phoebe Bridgers at the Greek on October 20, 2022" fills in the show for you to check
• Choose a photo of a festival poster to read the lineup, or of a playbill to read the cast
• Import tickets from Apple Wallet passes and email confirmations

REMEMBER EVERY NIGHT
• Setlists in order, encore included. Edit them, or write your own
• See which songs were rare, and which you heard live for the first time
• Photos and videos kept with each show, with the performers tagged
• Your seat, what you paid, and your notes
• Theatre casts with roles, and full festival lineups

KNOW THE SETLIST BEFORE DOORS
• Likely setlists for many upcoming concerts, based on the artist's recent shows, with a confidence score
• Play short song previews

HEAR ABOUT NEW SHOWS
• Follow artists, venues and your region
• Discover lists newly announced shows, with ticket links
• An optional daily email with what's coming up and what's new

SEE YOUR HISTORY
• A map of every venue you've been to
• Timeline and calendar views
• Stats on your shows, spending, top artists and top venues

ON IPHONE AND IPAD
• Your logbook opens without a connection, and changes sync when you're back online
• Light and dark themes
• Sign in with Apple or Google

SUBSCRIPTION
• $2.99 a month or $24.99 a year, in US dollars
• New subscribers get 14 days free. The first payment is taken when the trial ends, unless you cancel at least 24 hours before that
• One subscription works in the iPhone and iPad app and on the Showbook website, with the same Showbook account
• Payment is charged to your Apple Account. The subscription renews automatically at the same price and length unless you cancel at least 24 hours before the current period ends
• Manage or cancel it in your device's Settings, under your name and Subscriptions
• If your subscription ends, your shows are kept and come back when you subscribe again

Terms of use: https://showbook.ethanasm.me/terms
Privacy policy: https://showbook.ethanasm.me/privacy

Screenshot photo credits: https://github.com/ethanasm/showbook/blob/main/docs/screenshots/CREDITS.md
```

### Keywords (100 bytes)

Commas without spaces. Leave out "showbook", which is indexed already, and other
companies' names.

```
concert,setlist,gig,live music,theatre,comedy,festival,tracker,tickets,venue,diary,logbook
```

### Other fields

| Field | Answer |
|:--|:--|
| Version | 1.0.0 |
| Primary category | Entertainment |
| Secondary category | Music |
| Support URL | `https://showbook.ethanasm.me/support` |
| Marketing URL | `https://showbook.ethanasm.me` |
| Privacy policy URL | `https://showbook.ethanasm.me/privacy` |
| Copyright | 2026 Ethan Smith |
| License agreement | Apple's standard one. Showbook's own terms are linked in the description |
| App price | Free, because the subscription is sold inside the app |
| Availability | United States only, for the app and both subscriptions |
| iPhone and iPad apps on Mac, and on Apple Vision Pro | Off until someone has tested the app there |

### Subscriptions

One group, both at the same level, each with two weeks free as an introductory
offer for new subscribers. No Family Sharing and no billing grace period.

| Product | Display name | Description | Price |
|:--|:--|:--|--:|
| `showbook_monthly` | Showbook Monthly | Track the live shows you see | $2.99 a month |
| `showbook_yearly` | Showbook Yearly | Track the live shows you see | $24.99 a year |

Attach both to version 1.0.0. An app's first subscriptions are
[reviewed with a new version](https://developer.apple.com/help/app-store-connect/manage-subscriptions/offer-auto-renewable-subscriptions/).
Each also needs a screenshot of the subscribe screen for the reviewer.

---

## App Review information

Leave "Sign-in required" off: there is no Showbook password to give. Fill in the
contact name, phone and email in App Store Connect, not here.

Apple asks for a demo account with an ended subscription, so that a reviewer can
see the whole purchase. Showbook has no passwords to hand over, so the note offers
a new sign-in instead, which opens on the same screen. Have a test account whose
subscription has ended ready in case they still ask.

### Notes (4,000 bytes)

```
WHAT IT IS
Showbook is a personal logbook for people who go to concerts, theatre, comedy and festivals. It is private: people can't see each other's shows, photos or notes, or message each other. Using it needs an auto-renewable subscription. It is offered in the United States only.

LOOK AROUND WITHOUT AN ACCOUNT
On the first screen, tap "Try the demo, no sign-in". It opens a sample account with past and upcoming shows, setlists, followed artists and venues, and the map, without a subscription. The demo is shared and read-only, so saving a change shows a message instead.

TEST THE SUBSCRIPTION AND EVERYTHING ELSE
1. Leave the demo with "Sign in" in its banner, or the person icon and then "Sign out". Sign in with Apple. Any Apple Account works, and a new Showbook account is created. Showbook has no passwords, so we offer this in place of a demo account with an expired subscription: a new account opens on the same purchase screen.
2. The screen is "Subscribe to Showbook". Choose $2.99 a month (showbook_monthly) or $24.99 a year (showbook_yearly). Both start with 14 days free for new subscribers. "Restore purchases" and links to the terms and privacy policy are on the same screen.
3. After the sandbox purchase, a short setup asks for your location, region and past tickets. Every step can be skipped. Then the full app opens, and you can add, edit and delete shows.
To see the subscription later: person icon on Home, then Manage subscription.

The subscription belongs to the Showbook account, so it also opens our website, where the same subscription is sold. The app has no link to buy there.

DELETE AN ACCOUNT
Person icon on Home, "Delete shows or account", then Delete account. It is also on the subscribe screen, so it works without subscribing.

OPTIONAL CONNECTIONS (person icon on Home)
- Ticket emails: scan Gmail (read-only) or forward tickets to a private address. The user picks which shows to add.
- AI assistants: connect Claude or another assistant, which can then read the user's shows, add shows and follow artists and venues. It can't edit or delete shows.
- Apple Music: a user can connect it to follow artists from their library, save songs, and make playlists from setlists. New playlists are public in Apple Music where Apple allows it. It needs their own Apple Music subscription. Showbook doesn't stream Apple Music. Song previews are iTunes clips, each with a "Listen on Apple Music" badge that opens the song, and need no connection.
- Spotify: on for a few existing accounts only, because Spotify limits our app to five users. Its screens don't appear for anyone else, including the demo and new subscribers.

OUTSIDE SERVICES
Sign-in: Apple, Google. Payments: Apple, with RevenueCat keeping track of subscriptions. Event data: Ticketmaster. Setlists: setlist.fm. Venue search and photos: Google Places. Artist photos: Wikimedia Commons, Ticketmaster. AI: Groq reads typed shows, posters, playbills, PDF tickets and ticket emails, and writes the confirmation after a save and the start of the daily email (from the user's name, seats and shows). Langfuse records the requests so we can fix mistakes. The app asks before any of it is sent; the user can say no and add shows by hand, or change the answer with "AI help" (person icon on Home). Photo storage and incoming ticket emails: Cloudflare. Daily email: Resend.
```

---

## Age rating

The subscription changes nothing: Apple's form doesn't ask about purchases.

| Question | Answer | Why |
|:--|:--|:--|
| Parental controls, age assurance | No | Neither exists |
| Unrestricted web access | No | Links open one page each. There is no address bar |
| User-generated content | No | Shows, photos and notes are seen only by the person who added them |
| Social media, messaging and chat, shared location | No | People can't reach each other. The add-a-show chat is with the app |
| Advertising | No | There is none |
| Profanity or crude humor | **Infrequent** | Song titles, song previews and show names come from outside and aren't filtered |
| Mature or suggestive themes | **Infrequent** | The same |
| Alcohol, tobacco or drug use or references | **Infrequent** | The same |
| Every other content question | None | |

That makes it 13+, because of the alcohol and drug references. Answering "none" to
all three would give 4+, but Apple asks for honest answers (2.3.6).

Showbook's terms set no minimum age, so there is nothing to override. If they ever
ask for more than 13, choose "Override to Higher Age Rating":
[Apple requires it](https://developer.apple.com/help/app-store-connect/manage-app-information/set-an-app-age-rating/).

## App Privacy

For every row: linked to the person, never used for tracking.
The privacy page says the same under "Cookies and tracking"; change both together.

| Data type | What it is | Purposes |
|:--|:--|:--|
| Name, Email Address | From Google or Apple sign-in | App Functionality |
| User ID | The Showbook account ID, which RevenueCat also gets | App Functionality, Analytics |
| Device ID | Apple's vendor ID for the device (IDFV), which RevenueCat gets, and a random ID for the installed app, which Expo gets when the app checks for updates | App Functionality, Analytics |
| Purchase History | The subscription, plus ticket prices from imports | App Functionality, Analytics |
| Coarse Location | Home region. RevenueCat works out the country from the internet address | App Functionality, Analytics |
| Product Interaction | The days someone used Showbook, and plays from a connected music service | App Functionality, Analytics |
| Photos or Videos | What people attach to shows | App Functionality |
| Other User Content | Shows, notes, chat text | App Functionality |
| Emails or Text Messages | Ticket emails read during an import | App Functionality |
| Crash Data, Other Diagnostic Data | Crash and error reports. Expo also gets the error text if the app crashes while starting | App Functionality |

- **Home region is coarse.** When someone shares their location during setup, the
  app and the server both round it to two decimals (about 0.7 miles) before it is
  saved. Apple calls three or more decimals precise.
- **Payment Info: not collected.** Apple takes the payment and Showbook never sees
  a card.
- **Why Device ID, from RevenueCat:** its iPhone code sends the vendor ID in a header
  on every request (`X-Apple-Device-Identifier`; read in purchases-ios 5.105.0).
  `automaticDeviceIdentifierCollectionEnabled: false` in
  `apps/mobile/lib/apple-purchases.ts` stops the attribution identifiers but not
  that header, and react-native-purchases 11.1.1 has no setting that does. Version
  12.1.0 adds one (`deviceIdentifierCollectionMode`). RevenueCat's guide mentions
  Device ID only for advertising identifiers, but Apple's question covers any
  device-level ID. The advertising ID isn't collected.
- **Why Device ID and Crash Data, from Expo:**
  [Expo's guide](https://docs.expo.dev/eas-update/store-privacy-declarations/) lists
  both for apps with over-the-air updates, Device ID for Analytics too. So dropping
  RevenueCat's header wouldn't remove the Device ID row. Expo's guide says its ID
  isn't linked to the person. The row stays linked because RevenueCat gets the
  vendor ID together with the account ID.
- **Why Analytics:** RevenueCat says every app using it has to
  [declare purchases for Analytics and App Functionality](https://www.revenuecat.com/docs/platform-resources/apple-platform-resources/apple-app-privacy).

---

## Before submitting

The text above is written for launch day. These have to be true first:

- [ ] Subscriptions are on, and a sandbox purchase opens the app on the live
  server. App Review buys in the sandbox, and today the live server sells nothing.
- [ ] The subscribe screen no longer says "Test mode: nothing is charged".
- [ ] Anyone can sign up. A reviewer's new account must not be refused by an
  invitation list or the account limit.
- [ ] Everything under "Before anyone can buy" in
  [`GUARDRAILS.md`](../GUARDRAILS.md#subscription) is done.
- [ ] Sign in with Apple works in production; the reviewer signs in with it.
- [ ] Regions saved before the rounding are rounded too.
- [ ] No stored photo holds a GPS position. New uploads have it removed on the server
  (`packages/api/src/strip-location.ts`); one photo from before that still has it.
- [ ] The terms describe the subscription, and the privacy policy no longer says
  "You can't pay for Showbook yet". It already says that RevenueCat gets the
  account ID when the iPhone's subscribe screen opens and, for someone who
  subscribed through Apple, when the app opens, and that it works out a country.
- [ ] `SHOWBOOK_DEMO_ENABLED=1` in production.
- [x] The app asks before it sends anything to Groq (5.1.2(i)): one question
  covers typed shows, uploads, saved shows and the daily email. Gmail import and
  email forwarding ask their own.
- [ ] The iPhone and iPad models and iOS versions it was tested on are added to
  the review note. Apple asks for them.

---

## Screenshots

`pnpm screenshots:store` writes them to `/tmp/showbook-store`: six each for
iPhone (1206 × 2622) and iPad (2752 × 2064). The artist photos in them are
Creative Commons files, which is why the description ends with a credits link.
It also makes a set for Google Play, which isn't part of this launch.

---

## Verify limits

```bash
node -e 's=require("fs").readFileSync(0,"utf8").trim();console.log([...s].length, "characters", Buffer.byteLength(s), "bytes")' <<'EOF'
<paste field text here>
EOF
```
