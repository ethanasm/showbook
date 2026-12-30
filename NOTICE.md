# Rights and third-party material

## Showbook's own code and artwork

Copyright © 2026 Ethan Smith. The [PolyForm Shield License 1.0.0](LICENSE)
covers the project's original contributions: the source code, the
documentation, the designs, and the logo and app icons. In short, it allows any
use except providing a product that competes with Showbook or with another
product the owner provides using this code; the license text decides.
Third-party material and trademarks keep their own terms.

The license applies from this version on. It does not relicense older
revisions: versions published with the MIT License keep it.

## Photos

- The crowd photo (`apps/web/public/signin-crowd.webp`) is
  ["Smoke and light beams"](https://commons.wikimedia.org/?curid=58822758) by
  Daniel Robert, CC0, cropped. It is also in the pictures in
  `apps/mobile/images/signin/`.
- The photos inside the pictures in `docs/screenshots/` come from Wikimedia
  Commons. Each keeps its own license, and
  [the credits](docs/screenshots/CREDITS.md) list the author and license of
  every one.
- The map in `docs/screenshots/web-map-dark.webp` uses tiles © Esri, HERE,
  Garmin and [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
- `apps/web/tests/fixtures/playbills/Hadestown.png` is a photo of a printed
  theatre program, used only to test reading a cast list. The program belongs
  to its publisher and the license does not cover it.

## Badges and logos

- The Google Maps logo (`packages/shared/src/photo-credit.ts`) comes from
  Google's attribution assets and is shown with Google's venue photos, as
  Google requires.
- The "Get it on iTunes Store" badge (`apps/web/public/itunes-store-badge.svg`,
  `apps/mobile/images/itunes-store-badge*.png`) is Apple's artwork, shown with
  Apple's song previews, as Apple requires.

The license does not cover either.

## Code

`patches/react-native-draggable-flatlist@4.0.3.patch` changes and quotes parts
of [react-native-draggable-flatlist](https://github.com/computerjazz/react-native-draggable-flatlist)
by Daniel Merrill, which is under the MIT License:

> MIT License
>
> Copyright (c) 2019 computerjazz
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

The canvas, iPhone frame and browser frame helpers in `docs/design/`
(`design-canvas.jsx`, `ios-frame.jsx` and `browser-window.jsx`) came with Claude
Design and are not claimed as Showbook's own work.

Packages installed from npm are not part of this repository and keep their own
licenses.

## Trademarks

Apple, Google, setlist.fm, Spotify and Ticketmaster names and logos belong to
their owners. They are used only to name or link to those services, which do not endorse
Showbook.
