# Showbook

Showbook keeps track of the concerts, plays, comedy nights and festivals you go to. Shows you have tickets for get a countdown, and shows you've been to keep their setlists and photos.

**[Try the demo](https://showbook.ethanasm.me/)** (no account needed)

![Showbook's front page: "Your life in shows" beside a scatter of big colorful tickets](docs/screenshots/web-signin.webp)

Open it and your next show is waiting at the top.

![Showbook's Home screen: a big yellow ticket for Mitski at Radio City Music Hall with 16 days to go, above the next three shows and the last three](docs/screenshots/web-home-dark.webp)

## Before the show

Showbook looks at what the artist has been playing on this tour and guesses your setlist. On the website, a confident guess stays covered until you ask to see it, in case you'd rather be surprised. One button turns it into an Apple Music playlist, so you can learn the words on the way there.

![The predicted setlist for Mitski: each song with how many of the last 12 shows it was played at, next to a card that makes an Apple Music playlist](docs/screenshots/web-predicted-setlist-light.webp)

Plans change, so if Ticketmaster moves, postpones or cancels the show, its page tells you what's different and keeps your ticket and notes. You can also add your shows to your own calendar app with a private link.

## On the night

On the day of the show, its page has your seat, the start time and directions. Add when doors open and which entrance to use, or forward the venue's email and Showbook picks them out for you to check. Once it knows when doors open, it counts down for you.

![The page for a Wet Leg show tonight at Brooklyn Paramount, with 42 minutes until doors](docs/screenshots/web-show-night-dark.webp)

## After the show

The page then becomes your record of it. The real setlist arrives once someone posts it on [setlist.fm](https://www.setlist.fm), and you can add your photos, your seat, what you paid and anything you want to remember.

![The page for a Fontaines D.C. show at Brooklyn Paramount, open on the photos from that night](docs/screenshots/web-show-media-dark.webp)

Couldn't make it after all? Mark the show as missed or sold, and it won't count as one you've been to.

Keep it up for a while and you get to find out how many shows you really go to, which room you can't stay away from, and what it has all cost you.

![All-time stats: 27 shows, $2,980 spent, 16 venues and 22 artists, with a chart of this year's shows and the venues and artists seen most](docs/screenshots/web-stats-light.webp)

There's a map of everywhere you've been, too.

![A map of New York with a dot for each venue, bigger where there have been more shows](docs/screenshots/web-map-dark.webp)

## The next one

Follow the artists and venues you care about. When they announce something, it shows up in Discover with the on-sale date, and in a morning email if you want one.

![Discover: newly announced shows by date, each marked sold out, on sale or presale, with a Watch button](docs/screenshots/web-discover-light.webp)

## On your phone

The iPhone app does nearly everything the website does, and your shows are still there when the venue has no signal. It works on iPad, and the same code builds for Android. It isn't in the App Store yet.

<p align="center">
  <img src="docs/screenshots/iphone-home-dark.webp" width="31%" alt="Home on iPhone, with the Mitski ticket and the next few shows">
  <img src="docs/screenshots/iphone-predicted-setlist-light.webp" width="31%" alt="The predicted Mitski setlist on iPhone">
  <img src="docs/screenshots/iphone-photos-dark.webp" width="31%" alt="Photos from the Fontaines D.C. show on iPhone">
</p>

## Adding your shows

Search for the show and pick it, or type something like "Hozier at Madison Square Garden on 9/26" in the chat and let Showbook fill in the rest. If you already have the ticket, Showbook can read it from your email, a PDF or, on iPhone, Apple Wallet, and you check it before it's saved. If you use setlist.fm, you can bring over the shows you've marked there.

No ticket yet? Press Watch to keep an eye on a show until you decide. Its page tells you when tickets go on sale, if the seller has said. Forward a presale email to your private Showbook address and it keeps the code there too, once you've checked it.

Spotted a poster or flyer? Give Showbook a photo of it. It reads what it can, and you check the details before you watch the show.

## The code

Showbook is TypeScript throughout: Next.js, Expo, tRPC and Postgres. The [development guide](docs/development.md) has a tour of the code, the commands and the tests.

More to read:

- [Asking Claude about your shows](docs/ask-claude.md)
- [Where the show data comes from](docs/specs/data-sources.md) and [how setlists are predicted](docs/specs/setlist-intelligence/README.md)

Questions are welcome at [showbook@ethanasm.me](mailto:showbook@ethanasm.me). If you've found a security problem, please [report it privately](docs/SECURITY.md).

The account in the pictures is made up. The photos in it are real and come from Wikimedia Commons ([credits](docs/screenshots/CREDITS.md)).

Copyright © 2026 Ethan Smith. The code is public to read, learn from and change under the [PolyForm Shield License 1.0.0](LICENSE). In short, it allows any use except providing a product that competes with Showbook or with another product the owner provides using this code; the license text decides. [Other people's work](NOTICE.md) in this repository keeps its own terms.
