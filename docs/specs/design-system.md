# Datebook design system

The visual system for web (`apps/web`) and mobile (`apps/mobile`). It
replaces the "Marquee" handoff in `docs/design/`, which stays as reference.
The mockups live on a private Claude Design canvas (sections "C · Datebook");
the build plan and decision record are in the knowledge vault at
`brain/projects/showbook/plans/2026-12-10-datebook-build-plan.md` and
`brain/projects/showbook/decisions/2026-12-10-datebook-redesign.md`.

Rules that hold everywhere:

- No functionality is removed. A control may move into a labelled menu or
  sheet, at every width.
- No bare icon buttons on list rows. Secondary row actions sit in a text
  popover on pointer devices and behind a more button that opens a sheet on
  touch devices.
- Every screen ships in light and dark. Compact mode (web) and Density
  (mobile) keep working.
- Text contrast: 4.5:1 for body text, 3:1 for text at 20px and above and for
  control boundaries. `--faint` is for placeholders and disabled text only.
- Touch targets: 44 by 44 minimum on web under 900px and on mobile.

## Tokens

### Colour

| Token (web / mobile) | Light | Dark |
|:--|:--|:--|
| `--bg` / `bg` | `#FFFFFF` | `#121318` |
| `--surface` / `surface` (cards, rows) | `#F6F7F9` | `#1B1D24` |
| `--surface2` / `surfaceRaised` (controls, chips) | `#F1F2F5` | `#23252D` |
| `--surface3` / `surfaceHover` (new: hover, pressed) | `#E6E8EC` | `#2B2E37` |
| `--ink` / `ink` | `#14151A` | `#F3F4F7` |
| `--muted` / `muted` | `#5E6370` | `#A3A8B5` |
| `--faint` / `faint` | `#9299A6` | `#6B7180` |
| `--rule` / `rule` | `#E6E8EC` | `#2B2E37` |
| `--rule-strong` / `ruleStrong` | `#DDE0E6` | `#343741` |
| `--control-line` / `controlLine` (outlined buttons, 3:1) | `#858A96` | `#747989` |
| `--rule-faint` | `#EEF0F3` | `#262830` |
| `--float` / `float` (new: popovers, sheets) | `#FFFFFF` | `#262830` |
| `--accent` / `accent` | `#FFD166` | `#FFD166` |
| `--accent-text` / `accentText` | `#1A1408` | `#1A1408` |
| `--accent-strong` (gold text) | `#8A6A00` | `#FFD166` |
| `--positive` / `positive` (new: Ticketed) | `#17694A` | `#7DDBA3` |
| `--danger` / `danger` | `#A61F2A` | `#FFA4AA` |

The yellow is the existing brand `#FFD166` in both themes. The mockups use
`#FFD23F`; build with `#FFD166`, so the app icon, splash, `ShowbookMark` and
the digest email need no new assets. Light mode stops using `#E5A800` as a
fill.

Kind colours gain a tint and an ink per kind. The solid `--kind-<k>` values
stay for map pins and bars.

| Kind | Tint light | Ink light | Tint dark | Ink dark |
|:--|:--|:--|:--|:--|
| concert | `#E3EEFF` | `#1D4FA8` | `#1A2A47` | `#8FB8FF` |
| comedy | `#EFE4FC` | `#6527A8` | `#2E1F45` | `#CFA6F7` |
| theatre | `#FFE5E6` | `#A61F2A` | `#45201F` | `#FFA4AA` |
| festival | `#DDF4EF` | `#17695D` | `#15332E` | `#6FD6C6` |
| sports | `#FFEBDD` | `#9A4A12` | `#40240F` | `#FFB98A` |
| film, unknown | `#EEF0F3` | `#5E6370` | `#262830` | `#A3A8B5` |

Names: web `--kind-<k>-tint`, `--kind-<k>-ink`; mobile
`tokens.kindTint(kind)`, `tokens.kindInk(kind)`; shared values in
`packages/shared` beside `KIND_COLORS` as `KIND_TINTS`.

### Type

Figtree replaces Archivo on web and Geist, Geist Mono and Fraunces on
mobile. This reverses the Archivo choice from the December typography pass.

- Weights 400, 500, 600, 700, 800.
- Web loads it as `--font-sans` (renamed from `--font-geist-sans` in the
  cleanup pass, Task 6.1). Mobile keeps the loaded
  family names (`'Geist Sans 400'` and so on) and maps them to Figtree files
  in `lib/fonts.ts`, with `'Fraunces'` mapped to Figtree 800. No call site
  changes. The names are renamed once every screen has moved.
- The scale from the December 2026 web declutter stays: 12, 14, 16, 20. Mockup
  sizes snap to it (13 to 12 or 14, 15 to 14 or 16, 17 and 18 to 16 or 20,
  22 to 20).
- `--fs-page` goes from 28 to 32. New `--fs-display`,
  `clamp(36px, 5vw, 56px)`, for the ticket title only. Mobile
  `TYPE_RAMP.heroTitle` goes to 36/40, `screenTitle` to 28/32.
- Tabular figures stay on `body`.

### Shape and space

| Token | Web | Mobile `RADII` |
|:--|:--|:--|
| control inner, tags | `--r-xs: 10px` | `xs: 10` |
| inputs, menu items | `--r-sm: 14px` | `sm: 14` |
| rows, tiles | `--r-md: 18px` | `md: 18` |
| cards | `--r-lg: 24px` | `lg: 24` |
| ticket, sheets | `--r-xl: 28px` | `xl: 28` |
| chips, buttons | `--r-pill: 999px` | `pill: 999` |

- Surfaces are filled, not outlined. A rule is used only to separate items
  inside one surface.
- One shadow, for floating surfaces only: `0 8px 24px rgba(20,21,26,.14)`
  plus a 1px `--rule` ring.
- Control heights: 44 default, 36 in segmented controls and compact mode.
- Web content width: 1120 (`--content-max`), 1376 on Map.

## Responsive behavior

### Web width classes

One set replaces every stray breakpoint. Constants live in
`apps/web/lib/breakpoints.ts`; CSS uses the literal values.

| Class | Width | Typical device |
|:--|:--|:--|
| compact | under 600 | phones, Safari in iPad Slide Over |
| medium | 600 to 899 | iPad mini and 11 inch in portrait, half-width desktop windows |
| expanded | 900 to 1199 | iPad 13 inch portrait, iPad 11 inch landscape, small laptops |
| wide | 1200 and up | iPad 13 inch landscape, desktops |

Rules that hold at every class:

- Width decisions are media queries or container queries. JS reads width
  only through `useWidthClass()`, which subscribes to `matchMedia`, so a
  drag across a breakpoint re-lays out live. The two `window.innerWidth`
  reads go.
- Input is separate from width. `@media (hover: hover) and (pointer: fine)`
  enables the hover popover on rows. Everything else, including an iPad at
  1366 wide, gets the more button and a sheet or anchored menu.
- No horizontal page scroll at any width from 320 up. Tables become rows.
- Under 500px of height (phone landscape, short windows) sticky bars stop
  being sticky.
- Content is capped at `--content-max` and centred; above 1600 the margins
  grow, the columns do not. Map is the exception and fills the window.

Shell:

| Class | Navigation |
|:--|:--|
| compact | Bottom bar: Home, Shows, Add (yellow), Map, Discover. Header row holds the page title, search and the avatar menu (Venues, Artists, Settings, Admin, Sign out). |
| medium | Same bottom bar, capped at 560 wide and centred. Header row gains a search field. |
| expanded | Top bar: mark, six links without counts, search as an icon button, Add as an icon button with a visible label on hover and for screen readers, avatar menu. |
| wide | Top bar as drawn: wordmark, six links with counts, search field with the shortcut hint, "Add a show" button, avatar menu. |

Per screen:

| Screen | compact | medium | expanded | wide |
|:--|:--|:--|:--|:--|
| Home | Ticket, then one list under the other | Same | Ticket full width, lists in two columns | Same |
| Discover | A strip with All dates, the next four days with something on, and a calendar: a day filters the list. Productions with several dates first (three, then Show all), then one heading per day, in small gold capitals (body size, 700, `--accent-strong`) so it never reads as a show; row: act, venue, sale status with the start time (a production: its dates), and Watch as its only button, a tap anywhere else opens the details in a sheet; one Filters button opens every filter in a sheet; Following opens as a full sheet | Same, list capped at 720 | Following panel opens as a 360 side panel over the list | Following panel sits beside the list |
| Shows list | Cards as on mobile; Upcoming and Past segment full width; view toggle and Import in a second row | Rows with venue on a second line | Rows with a venue column, no relative-time column | As drawn, five columns |
| Shows calendar | Month grid with dots, selected day list below | Grid with event labels; month list below | Grid plus side list | As drawn |
| Shows stats | Tiles two up; one card per row | Tiles four up; cards two up | As drawn | As drawn |
| Show detail | Ticket stacks; tabs scroll sideways; one column; the rest behind Show options | Ticket side by side; one column capped at 720 | Two columns, side column 300 | As drawn |
| Add | Two steps: the show, then the ticket under its preview; chat opens on request, Import opens the list of sources over the form | Same, capped at 640 | Step 1 beside a 320 side column; step 2 with the preview ticket beside the form | As drawn |
| Map | Map fills; layers scroll sideways; venue inspector is a bottom sheet with three detents | Same, sheet capped at 480 and anchored left | Inspector is a floating 360 panel | As drawn |
| Venues, Artists lists | Cards one up | Cards two up | Three up or table | Table with columns |
| Venue, Artist, Song detail | One column | One column capped at 720 | Two columns | Two columns |
| Settings (`/preferences`) | One column of row groups; a row with more to it opens in place | One column capped at 640 | Same as medium | Same as medium |
| Admin, Admin eval | One column; tables become rows | Same | Tables | Tables |
| Modals | Full-height sheet from the bottom | Centred, 560 wide | Centred, 620 wide | Centred, 620 wide |
| Global search | Full screen | Centred palette 560 | Centred palette 640 | Centred palette 640 |
| Consent, public pages | One column, 16 padding | Centred card 480 | Centred card 480 | Centred card 480 |
| Sign-in | Tickets on yellow, dark sheet under them | As compact, content 480 wide | Black type on yellow at the left, tickets at the right | As expanded |

### Mobile width classes

`lib/responsive.ts` gains a middle class. `tablet` keeps its name and its
900 threshold so `SplitViewLayout` call sites do not change.

| Class | Window width | Devices and modes |
|:--|:--|:--|
| phone | under 600pt | iPhones; iPad Slide Over (320, 375); iPad 11 inch Split View at half (about 590) |
| medium | 600 to 899pt | iPad mini portrait (744); iPad 10.9 and 11 inch portrait (820, 834); iPad 13 inch Split View at half (678) |
| tablet | 900pt and up | iPad 13 inch portrait (1024, 1032); every iPad in landscape (1133 to 1376); Split View at two thirds on the 13 inch (981) |

Rules:

- The class comes from the window width, not the device, and updates on
  rotation, Split View, Slide Over and Stage Manager resizes.
- iPhone stays portrait-locked. iPad supports all four orientations.
- Content never stretches past a readable width. `medium` centres a 640pt
  column (720 for lists). `tablet` uses two panes.
- Grids ask for a minimum tile width and take as many columns as fit.
- Sheets: bottom sheet on `phone`; centred form sheet, 540pt wide and at
  most 80% tall, on `medium` and `tablet`.

| Screen | phone | medium | tablet |
|:--|:--|:--|:--|
| Tab shell | Bottom tabs with the yellow Add | Bottom tabs, bar capped at 560 | Left rail (exists today) with the yellow Add at the top |
| Home | Ticket, then one list under the other | Same | Ticket full width, lists in two columns |
| Shows | As drawn | List capped at 720 | List and detail split (exists today) |
| Shows calendar, stats | As drawn | Grid capped at 640; stats tiles four up | Calendar and day list side by side; stats in two columns |
| Show detail and tabs | As drawn | Column capped at 720, media three to four up | Inside the split detail pane, or two columns when opened alone |
| Edit show, Setlist editor, Add media, Tag | Full screen | Form sheet | Form sheet |
| Discover | As drawn | List capped at 720 | List with the Following panel beside it |
| Map | Inspector as a bottom sheet | Sheet capped at 480, anchored left | Inspector as a 360pt side panel |
| Add | Two steps, chat opened on request, Import opening the list of sources over the form | Column and chat capped at 640 | Form and a side column with the ways to start, then the preview ticket; chat when open |
| Me, Following, connection screens | As drawn | Column capped at 640 | Column capped at 640 |
| Venues, Artists | List | Cards two up | List and detail split |
| Search | Full screen | Capped at 640 | Capped at 640 |
| Media viewer | Full bleed | Full bleed | Full bleed |
| Sign-in | Tickets on yellow, dark sheet under them | As phone, content 480 wide | As phone, content 480 wide |
| First run, offline, over quota | As drawn | Centred, 480 wide | Centred, 480 wide |

### Sign-in picture

The website's sign-in is its home page (`/`), with the Google, Apple and demo
buttons; `/signin` redirects there. It and the phone app's sign-in screen
replaced `C-Signin` and `C-Mobile-Signin` in December 2026. Their colours are
the same in light and dark mode. The picture (four tickets, a setlist, a countdown, an announcement)
is drawn in `apps/web/app/_landing/SigninStage.tsx`; the phone app shows
pictures of it (`apps/mobile/components/SigninArt.tsx`). After a change, run
`node scripts/export-signin-art.mjs` against a running web server.

From 900 wide, the text and the tickets sit in the middle of the window as one
group. The tickets shrink to fit, so none of them leaves the window.
`--left` and `--fan` in `signin.css` hold the measured size of the fan; measure
again if a ticket moves.

The shows are made up. The crowd photo (`apps/web/public/signin-crowd.webp`) is
"Smoke and light beams" by Daniel Robert, CC0, from
[Wikimedia Commons](https://commons.wikimedia.org/?curid=58822758), cropped.

## Screen inventory

Every route and overlay on origin/main. "Mockup" names the canvas file, or
the sibling to build from when the screen was not drawn.

Width and iPad frames: every core screen has a web `expanded` (1024) and
`medium` (820) frame, named `C-<Screen>-Expanded` and `C-<Screen>-Medium`, and
an iPad `medium` (820 by 1180) and `tablet` (1366 by 1024) frame, named
`C-iPad-<Screen>-Medium` and `C-iPad-<Screen>-Tablet`. Core screens: Home,
Discover, Shows, Show detail and Add on web; Home, Shows, Show detail, Map and
Add on iPad. Every frame has a `-Dark` sibling.

### Web

| # | Route or surface | Main files (`apps/web/`) | Mockup |
|:--|:--|:--|:--|
| W1 | Shell: top bar, bottom bar, footer | `components/AppShell.tsx`, `design-system/TopBar.tsx`, `SiteFooter.tsx` | nav in every `C-*` web file |
| W2 | `/home`, first visit | `app/(app)/home/View.client.tsx`, `components/home/*` | `C-Home`, then the approved V1 Home (2027-01-02) |
| W3 | `/discover`, Following panel, follow search, Spotify rail | `app/(app)/discover/*`, `components/discover/*` | `C-Discover` |
| W4 | `/shows` list, filter bar | `components/shows-list/ShowsListView.tsx`, `FilterBar.tsx` | `C-Shows`, `C-Shows-Past`, `C-Shows-Empty` |
| W5 | `/shows` calendar | `shows-list/CalendarView.tsx` | `C-Shows-Calendar` |
| W6 | `/shows` stats | `shows-list/StatsView.tsx` | `C-Shows-Stats` |
| W7 | Import modal (Gmail, setlist.fm) | `shows-list/BulkImportModal.tsx`, `components/add/AddShowGmail.tsx` | `C-Shows-Import` |
| W8 | `/shows/[id]` overview, delete confirm | `components/show-tabs/OverviewTab.tsx`, `DeleteShowConfirmModal.tsx` | `C-Show` |
| W9 | Setlist tab, all variants (predicted, rotating, improvised, theatrical, festival, spoiler curtain, hype playlist, track preview) | `components/show-tabs/*Setlist*`, `SpoilerCurtain.tsx`, `HypePlaylistCard.tsx` | `C-Show-Setlist`; other variants from it |
| W10 | Media tab, uploader | `show-tabs/MediaTab.tsx`, `components/media/*` | `C-Show-Media` |
| W11 | Notes tab | `show-tabs/NotesTab.tsx` | `C-Show-Notes` |
| W12 | `/songs/[songId]` | `app/(app)/songs/[songId]/page.tsx` | sibling: `C-Show` |
| W13 | `/add` for all four kinds, edit mode, chat, preview, festival lineup modal, media staging, added toast, import list and its pages | `app/(app)/add/*`, `components/add/*`, `components/import/*` | `C-Add`, `C-Add-Festival`, `C-Add-Theatre`; comedy and edit from `C-Add` |
| W14 | `/map`, inspector, export menu | `app/(app)/map/*` | `C-Map` |
| W15 | `/venues`, `/venues/[id]`, venue search modal | `app/(app)/venues/*`, `components/VenueSearchModal.tsx` | `C-Venues`, `C-Venue`; venue search modal from `C-Shows-Import` |
| W16 | `/artists`, `/artists/[id]`, follow button | `app/(app)/artists/*`, `components/FollowButton.tsx` | `C-Artists`, `C-Artist` |
| W17 | Settings (`/preferences`): connections, preferences, your stuff; artist import, scrape config | `app/(app)/preferences/View.client.tsx`, `components/preferences/*`, `RegionSearchModal.tsx`, `components/spotify/*` | `C-Preferences`; modals from `C-Shows-Import` |
| W18 | `/admin`, `/admin/eval` | `app/(app)/admin/*` | sibling: `C-Preferences` |
| W19 | Global search palette, list search bar | `components/GlobalSearch.tsx`, `ListSearchBar.tsx` | sibling: `.float` panel in `C-Shows-Import` |
| W20 | Context menu, tooltip, pagination footer, sort header, editable name | `components/ContextMenu.tsx`, `design-system/Tooltip.tsx`, `PaginationFooter.tsx`, `SortHeader.tsx`, `EditableName.tsx` | popover in `C-Shows`; pager in `C-Shows-Past` |
| W21 | Loading skeletons (nine `loading.tsx`), navigation progress | `components/PageSkeleton.tsx`, `NavigationProgress.tsx` | derive from each screen |
| W22 | `(app)/error`, `not-found`, `global-error`, empty and centred messages | `app/(app)/error.tsx`, `app/not-found.tsx`, `app/global-error.tsx`, `design-system/EmptyState.tsx`, `CenteredMessage.tsx` | `C-Shows-Empty` |
| W23 | `/signin` | redirect in `next.config.ts` | none; sign-in is on `/` (W27) |
| W24 | `/oauth/authorize` consent | `app/(public)/oauth/authorize/*` | `C-Consent` |
| W25 | `/privacy`, `/terms`, `/account-deletion`, `/support` | `app/(public)/*` | prose page, 68ch |
| W26 | `/dev/components`, `/dev/rotating-setlist` | `app/dev/*` | becomes the primitive gallery |
| W27 | `/`: the public home page and sign-in; signed-in visitors go to `/home` | `app/page.tsx`, `app/_landing/*` | its top is the [Sign-in picture](#sign-in-picture) |
| W28 | Daily digest and health summary emails | `packages/emails/src/*.tsx` | none; light tokens only, no dark theme (`color-scheme: light only`) |

### Mobile

| # | Route or surface | Main files (`apps/mobile/`) | Mockup |
|:--|:--|:--|:--|
| M1 | Tab shell and rail, top bar, screen wrapper | `app/(tabs)/_layout.tsx`, `components/TopBar.tsx`, `ScreenWrapper.tsx` | tab bar in every `C-Mobile-*` |
| M2 | Home, first visit | `app/(tabs)/index.tsx`, `components/HomeHeader.tsx`, `components/home/*` | `C-Mobile-Home`, then the approved V1 Home (2027-01-02) |
| M3 | Shows timeline, action sheet, mark ticketed sheet | `app/(tabs)/shows.tsx`, `components/ShowCard.tsx`, `ShowActionSheet.tsx`, `MarkTicketedSheet.tsx` | `C-Mobile-Shows`, `-Shows-Sheet`, `-Shows-Past`, `-Shows-Empty` |
| M4 | Shows calendar and stats | `components/CalendarGrid.tsx`, stats in `shows.tsx` | `C-Mobile-Shows-Calendar`, `-Shows-Stats` |
| M5 | Show detail and its four tabs, all setlist variants, mini player | `app/show/[id].tsx`, `components/show-tabs/*`, `components/show-page/*`, `PreviewMiniPlayer.tsx` | `C-Mobile-Show`, `-Show-Setlist`, `-Show-Media`, `-Show-Notes` |
| M6 | Edit show | `app/show/[id]/edit.tsx`, `components/ShowFormFields.tsx` | sibling: `C-Mobile-Add` |
| M7 | Setlist editor | `app/show/[id]/setlist.tsx` | `C-Mobile-Setlist-Edit` |
| M8 | Add media, tag media, media viewer | `app/show/[id]/upload.tsx`, `tag/[mediaId].tsx`, `app/media/[id].tsx`, `components/Uploader.tsx`, `MediaGrid.tsx` | `C-Mobile-Add-Media`; tag and viewer from it |
| M9 | Discover, its sheets (add, follow venue, follow artist, add region, unfollow), announcement action sheet | `app/(tabs)/discover.tsx`, `components/discover/*`, `UpcomingAnnouncementActionSheet.tsx` | `C-Mobile-Discover`, `-Discover-Sheet` |
| M10 | Map, aggregate sheet, edit venue location, rename venue | `app/(tabs)/map.tsx`, map style JSON, `EditVenueLocationSheet.tsx`, `RenameVenueSheet.tsx` | `C-Mobile-Map` |
| M11 | Add: two-step form, import, chat, saved card, lineup editor, typeaheads | `app/(tabs)/add.tsx`, `app/add/form.tsx`, `components/add/*`, `components/import/*`, `LineupEditor.tsx` | `C-Mobile-Add` |
| M12 | Festival poster, playbill extract, pick performance date, wallet and poster how-to sheets, festival and Gmail pickers | `app/add/festival-poster.tsx`, `PlaybillExtractSheet.tsx`, `PickPerformanceDateSheet.tsx`, `*HowToSheet.tsx`, `festival-lineup/*`, `gmail-import/*` | sibling: `C-Add-Festival`, `C-Mobile-Gmail` |
| M13 | Me, delete sheet, admin section, pending writes drawer | `app/me.tsx`, `components/AdminSection.tsx`, `ConnectedAppsSection.tsx`, `PendingWritesDrawer.tsx` | `C-Mobile-Me` |
| M14 | Following: artists, venues and regions | `app/following.tsx` | none; rows from `C-Mobile-Me` |
| M15 | Gmail, ticket emails, Spotify, Apple Music, AI assistants, their sheets | `app/integrations/*`, `GmailConsentSheet.tsx`, `SpotifyConnectSheet.tsx`, `spotify-import/*` | `C-Mobile-Gmail`, `C-Mobile-Spotify`; detail from them |
| M16 | Venues list and detail, Artists list and detail, Song detail | `app/venues/*`, `app/artists/*`, `app/songs/[id].tsx`, `VenueCard.tsx`, `ArtistCard.tsx` | `C-Mobile-Venues`, `-Venue`, `-Artists`, `-Artist`; Song detail from `C-Mobile-Artist` |
| M17 | Search | `app/search.tsx`, `components/SearchBar.tsx` | sibling: `C-Mobile-Shows` |
| M18 | Sign-in, first run (welcome, location, region, Gmail), splash | `app/(auth)/*`, `components/BrandSplash.tsx` | sign-in: see [Sign-in picture](#sign-in-picture); `C-Mobile-Welcome`, `-Region` (template for every first-run step) |
| M19 | Offline screen and banner, over quota, error boundary, banners, toast, skeletons, pull to refresh | `app/_offline.tsx`, `app/over-quota.tsx`, `components/OfflineBanner.tsx`, `ErrorBoundary.tsx`, `Banner.tsx`, `Toast.tsx`, `skeletons.tsx` | `C-Mobile-Shows-Empty` |
| M20 | `index`, `oauthredirect` | `app/index.tsx`, `app/oauthredirect.tsx` | redirect only, no work |
