# Showbook Mobile (`apps/mobile`)

Expo SDK 58 + Expo Router app. Read the
[repo-root `CLAUDE.md`](../../CLAUDE.md) first for project-wide
conventions; this file covers what's specific to the mobile app.

## Status

The app is feature-complete against the design handoff. The build
plan (`mobile-build.md`) and the planned-improvements backlog both
live in the knowledge vault (`brain/projects/showbook/plans/`) —
see the backlog for outstanding follow-ups (the smaller
remaining items called out in the post-M5 audit, which has otherwise
been fully addressed).

## Layout

- `app/` — Expo Router routes. `(auth)` is sign-in + first-run
  permissions, `(tabs)` is the 5-tab shell (Home, Shows, Add, Map,
  Me). The Add tab is the show form in two steps (the show, then the ticket
  and a note), with import and chat opened on request
  (`components/add/AddShowScreen`);
  `/add/form` renders the same screen as a modal for prefilled
  hand-offs. Stack routes for Show / Venue / Artist detail, Add form,
  Edit, setlist composer, media (upload / lightbox / tag),
  search, discover, integrations, and the offline / over-quota
  full-screen states all live alongside the tab group.
- `components/` — RN components: cards (`ShowCard`, `VenueCard`,
  `ArtistCard`), chrome (`TopBar`, `Sheet`, `Banner`, `Toast`),
  shared kit (`SegmentedControl`, `PullToRefresh`, `Skeleton`,
  `EmptyState`, `ErrorBoundary`), media (`MediaTile`, `MediaGrid`,
  `Uploader`), and the tablet `SplitViewLayout` (two-pane Shows list / detail; the tab bar itself becomes a left icon rail on tablet via `tabBarPosition` in `(tabs)/_layout.tsx`).
- Liquid Glass (iOS 26+): `lib/liquid-glass.ts` decides at launch.
  On an iPhone with Liquid Glass, `(tabs)/_layout.tsx` renders
  `NativeTabsLayout` (the system tab bar, glass for free) instead of
  the JS bar. iPad keeps the JS bar and left rail, because native tabs
  can't draw the rail. Under native tabs the bar floats over each
  screen: give a tab's main vertical list
  `contentInsetAdjustmentBehavior={tabBarScrollInset}`, and wrap
  bottom-docked UI in `TabBarSafeArea`. `GlassSurface` draws glass
  for floating controls and `Sheet` on any iOS 26+ device, honoring
  Reduce Transparency. Android, older iOS and the Expo web bundle
  keep the solid look.
- `lib/` — non-UI code:
  - `auth.ts` — sign-in (Google, Apple, demo) + token storage;
    `apple-signin.ts` is the Apple half
  - `trpc.ts` — bearer-auth tRPC client targeting `@showbook/api`
  - `cache/` — `expo-sqlite` cache + `useCachedQuery` + outbox +
    `warmup.ts` (offline pre-fetch walker) + `useForegroundWarmup`
  - `mutations/` — optimistic mutation runner + outbox replay
  - `media/` — chunked upload pipeline (presigned R2)
  - `setlist-intel/` — pure helpers for the Phase 10 4-tab show detail
    (badge resolver, preview player, style switcher, tab routing,
    Spotify deep-link)
  - `spotify-connection.ts` — mobile Spotify OAuth flow
  - `useFormState.ts`, `env.ts`
  - `feedback.ts`, `network.ts`, `theme.ts`, `responsive.ts`,
    `search.ts` (`useDebouncedValue` now lives in `@showbook/shared/hooks`)
- `e2e/flows/` — Maestro flow YAML

## Auth bridge

Native Google OAuth via `expo-auth-session`. The Google ID token is
sent to the web app's `POST /api/auth/mobile-token` endpoint, which
returns a NextAuth-compatible JWT stored in `expo-secure-store`.
Every tRPC request attaches that JWT as `Authorization: Bearer`.
Sign in with Apple (iPhone and iPad) sends the system sheet's one-time
code to `POST /api/auth/apple-token` and gets the same JWT back.

Google sign-in cannot be validated in Expo Go because Expo Go produces
an `exp://...` redirect URI that Google rejects for this native flow.
Use a development build locally (`pnpm mobile:ios`, then
`pnpm mobile:start` for JS-only reloads) or a signed native build. On an
iPhone the app doesn't start in Expo Go, nor in a development build from
before 0.13.0: both lack the code for the lock screen show.

The web side is documented in
[`../web/CLAUDE.md`](../web/CLAUDE.md). The web env must set
`GOOGLE_OAUTH_MOBILE_AUDIENCES` to the comma-separated list of iOS +
Android + (web preview) Google OAuth client IDs that are allowed to
mint a mobile token.

## Environment variables

Set locally via shell or `.env.local`. Mobile-side vars are prefixed
`EXPO_PUBLIC_` so Expo inlines them at build time.

| Var | Default | Required for |
|---|---|---|
| `EXPO_PUBLIC_API_URL` | - | tRPC target. Use `https://localhost:3001` for an iOS simulator pointed at the local web stack with the dev cert, or a LAN/tunnel URL for a physical device. |
| `EXPO_PUBLIC_GOOGLE_OAUTH_CLIENT_ID_IOS` | - | iOS sign-in |
| `EXPO_PUBLIC_GOOGLE_OAUTH_CLIENT_ID_ANDROID` | - | Android sign-in |
| `EXPO_PUBLIC_GOOGLE_OAUTH_CLIENT_ID_WEB` | - | Sign-in on every platform. `expo-auth-session/providers/google` uses the web client ID as the ID-token audience even on native iOS/Android, so this is required not just for web preview. |
| `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` | - | The Map tab (`react-native-maps`). Not used on iOS (Apple Maps is the default provider); **required on Android** — a missing key crashes the app the moment the Map tab's MapView initialises (a key with mismatched package/SHA-1 restrictions renders a blank map instead). Read by `app.config.ts` at config-resolution time and threaded into the `react-native-maps` plugin's `androidGoogleMapsApiKey` prop — the only path Expo prebuild honours (verified on SDK 56, unchanged through 58; `android.config.googleMaps.apiKey` is dead config; `lib/__tests__/maps-config.test.ts` pins this). Already in `eas.json` `preview.env` (inherited by `preview-store`, `e2e` and `production`) — see [`docs/specs/mobile-deployment.md`](../../docs/specs/mobile-deployment.md). Native-baked: a key change needs a new binary, not an OTA update. |
| `EXPO_PUBLIC_E2E_MODE` | unset | Maestro Cloud only — bypasses Google OAuth and reads a pre-baked JWT from SecureStore. Production builds ship with this unset; the bypass is dead code there. |
| `EXPO_PUBLIC_FORCE_OFFLINE` | unset | Set to `1` to pin `NetworkProvider` offline at module eval (skips the NetInfo subscription entirely). Used by the Playwright web harness + Maestro flows that need to exercise offline UX without flipping airplane mode. Production builds leave this unset. Runtime tests can also flip it via `__setForceOfflineForTest`. |

## Commands

From the repo root:

```bash
pnpm mobile:start      # Metro bundler for development client
pnpm mobile:ios        # build + install iOS development client
pnpm mobile:android    # build + install Android development client
pnpm mobile:android:go # Expo Go only; Google sign-in will not work
pnpm mobile:typecheck
pnpm mobile:lint
pnpm mobile:test
```

Or from `apps/mobile/`: `pnpm start` / `pnpm ios` / `pnpm android` /
`pnpm typecheck` / `pnpm lint` / `pnpm test`.

## Test coverage

The mobile app runs an 80% line / branch / function coverage gate
**scoped to `apps/mobile/lib/**` only**. Layout-heavy code under
`app/` and `components/` is intentionally excluded — see
[`docs/specs/mobile-testing-strategy.md`](../../docs/specs/mobile-testing-strategy.md)
for the rationale and the test plan. The gate is
enforced by `pnpm verify:coverage` (run on every PR by CI), which
merges per-package LCOV via `scripts/coverage-report.mjs`. Locally:

```bash
pnpm --filter mobile test:coverage   # writes coverage/mobile-unit.info
```

The gate is independent from web's 80% gate — a breach in either
scope fails CI, and the report identifies which scope fell short.

## Maestro E2E flows

The flows live under `e2e/flows/` (sign-in, add-show, lineup-editor, sign-out, plus
the Phase-10 show-detail / setlist / Spotify flows). The CI workflow
is **self-provisioning** — it mints the session from the running
backend and hardcodes the backend URL, so there are no
session/URL repo secrets to keep in sync:

- `EXPO_PUBLIC_E2E_MODE=1` flips `lib/auth.ts` into bypass mode (and
  enables the Android cleartext exception for the `10.0.2.2` backend
  — see the `IS_E2E_BUILD` plugin in `app.config.ts`).
- `EXPO_PUBLIC_E2E_TEST_TOKEN` / `EXPO_PUBLIC_E2E_TEST_USER_JSON` are
  minted by the **"Mint e2e session from the running backend"** step:
  it reads the `showbook-e2e-web` container's own `AUTH_SECRET` and
  `encode`s the bearer *inside the container* (same `next-auth` the
  decoder uses), and upserts the `maestro-e2e@showbook.test` user row
  in `showbook_e2e`. Because encode and decode share one library +
  secret, the token can't drift out of sync.
- `EXPO_PUBLIC_API_URL` is hardcoded to `http://10.0.2.2:3004` in the
  workflow — the emulator's alias for the runner host's loopback,
  where the `showbook-e2e` compose stack listens. The backend is
  **not prod**: it's `infra/docker-compose.e2e.yml` with its own
  database, `AUTH_SECRET`, and allowlist. Full runbook in
  `docs/specs/operations.md` § "Mobile e2e backend".
- A post-build assertion greps the APK bundle for
  `http://10.0.2.2:3004` and fails the build immediately if the URL
  wasn't inlined — no more discovering it 20 minutes later in Maestro.

The legacy `MAESTRO_E2E_TOKEN` / `MAESTRO_E2E_USER_JSON` /
`EXPO_PUBLIC_API_URL` repo secrets are no longer read and can be
deleted. `scripts/mint-e2e-token.mjs` (+ `pnpm mint:e2e-token`)
remains for ad-hoc local minting / curl smoke tests against the
stack on `localhost:5435`, but CI no longer depends on it.

**If a run 401s anyway** ("Couldn't load shows — UNAUTHORIZED",
`show-card-row-0` never appears; the sign-in step still "passes"
because E2E mode loads the baked session without validating it), the
mint step couldn't have produced a mismatched token — so look at the
**backend**: is `showbook-e2e-web` up (`pnpm e2e:logs`), and is
`maestro-e2e@showbook.test` on its `AUTH_ALLOWED_EMAILS` (an
allowlist miss logs `auth.mobile_session_denied` in
`docker logs showbook-e2e-web`)?

The helper (`scripts/mint-e2e-token.mjs`) signs the token exactly like
`apps/web/lib/mobile-token.ts` (`encodeMobileToken`: same secret +
`authjs.session-token` salt) and defaults to a 365-day lifetime so the
CI-only credential doesn't expire mid-PR. Paste both printed values
into Settings → Secrets and variables → Actions.

All three are inlined at build time, so `loadE2ETestSession` returns
the bundled session as soon as the user taps "Continue with Google"
— no in-app deeplink seeding step, no `runScript`/`openLink` dance in
the Maestro YAML. SecureStore (`e2e.test-token` / `e2e.test-user`)
is still checked as a fallback if a future change reintroduces a
debug deeplink handler.

The pure helpers `isE2EMode` and `loadE2ETestSession` are
unit-tested in `lib/__tests__/auth.test.ts` with explicit assertions
that (a) an unset `EXPO_PUBLIC_E2E_MODE` is treated as not-E2E so a
misconfigured deploy can't accidentally ship the bypass, and (b) the
bundled-env path takes priority over SecureStore so a stale device
keychain can't override the build-time token.

**Debugging a failed run.** On every PR run that fails, the workflow
pushes the cold-launch screenshot + the Maestro per-flow screenshots
to the existing `pr-screenshots` orphan branch under
`mobile-e2e/run-<id>/`, then posts a PR comment with the raw
`raw.githubusercontent.com` URLs and an inlined text-node dump of the
cold-launch UI hierarchy. Reviewers (and Claude on the web) can
`WebFetch` those URLs directly — no need to download the GitHub
Actions artifact. The same files are also preserved as the
`maestro-debug-<run-id>` artifact for 7 days.

**Automated (Android only):** `.github/workflows/mobile-e2e.yml`
runs nightly + on push-to-`main` + on PRs labeled `mobile-visual`,
on a self-hosted runner inside the prod WSL box. Both the APK build
(local Gradle, no EAS round-trip) and the Maestro flows run on that
runner — no paid services. One-time runner setup:

```bash
# On the prod box:
bash scripts/setup-runner.sh           # GH Actions runner itself
bash scripts/setup-runner-android.sh   # Android SDK + AVD + Maestro
```

**iOS** — `.github/workflows/mobile-ios.yml` runs both builds nightly
and on ready PRs with shared native changes or an uncertain comparison.
When shared inputs match, changing `e2e/ios-smoke/` runs the standard
app launches on iOS 26 and 27 against stubbed data. Changing
`e2e/ios-journey/` or `native-preview/` runs the [real-server journey](../../docs/specs/journey-tests.md#on-an-iphone)
on iOS 26. Update the relevant flow when renaming a control it uses.
See [CI workflows](../../docs/development.md#ci-workflows).

The full flows are manual. They need the
e2e backend, which a hosted Mac can't reach, so they are a pre-push
hygiene step on the dev Mac. From the repo root with the iOS Simulator
booted:

```bash
pnpm mobile:ios            # boot the simulator + start Metro
# in another terminal once the app is installed and signed in:
pnpm mobile:e2e:ios        # runs all 3 flows against the booted sim
pnpm mobile:e2e:dry        # no device — just YAML validation
```

`EXPO_PUBLIC_E2E_TEST_TOKEN` and `EXPO_PUBLIC_E2E_TEST_USER_JSON`
need to be exported in the shell before `pnpm mobile:ios` so they
get inlined into the development build; otherwise the bypass falls
through to an empty SecureStore and the sign-in tap surfaces
`invalid_response`.

See `docs/specs/mobile-testing-strategy.md` § Wave F for the
rationale on the Android-CI / iOS-manual split.

## Offline mode

The app is offline-first for the personal logbook. Three pieces:

- **Cache warm-up** (`lib/cache/warmup.ts`) — `warmCacheForOfflineUse`
  walks every read query for the user's shows, venues, performers (and
  the per-show setlist-intel data: `shows.detail`, `media.listForShow`,
  `setlistIntel.predictedSetlist`, plus past-only `songBadges` and
  `trackPreviewsForShow`) and writes each into the React Query cache.
  The persister attached by `CacheBridge` then writes them to SQLite for
  free. Triggers: post sign-in (in `TrpcProviders`), foreground if
  `lastWarmupAt > 6h` (`useForegroundWarmup`), and the Offline
  copy row on Me.
- **Outbox** (`lib/cache/outbox.ts`) — `PendingMutation` covers show
  CRUD + setlist + notes + venue / performer follow-unfollow + every
  `preferences.*` mutation + the two Spotify playlist exports
  (`spotify.createHypePlaylist` / `createHeardPlaylist`). The dispatcher
  in `OfflineBridge` swallows 404 / 409 on idempotent paths (follow /
  unfollow / removeRegion) so a queued change that's already in target
  state on the server doesn't stick forever.
  - Writes to the same record go out in order, one at a time, and an older
    whole-value write (notes, setlist, ticket status) is dropped once a newer
    one has landed (`lib/cache/outbox-order.ts`). A new mutation needs a target
    there.
  - Rows belong to a user (`setCacheUser`). Sign-out keeps unsent rows for
    that account's next sign-in and wipes the rest of the cache
    (`clearCacheOnSignOut`).
  - A write the server turns down is marked `refused` and is only sent again
    by "Retry all" on the Pending changes sheet. A replay that got something
    through invalidates every query, so the screens catch up.
- **Offline placeholders** — Search / Spotify integrations render
  `components/OfflineEmptyState.tsx` when `useNetwork().online` is
  false (no cached payload to fall back on for those routes).
  Everything else (Home / Shows / Venues / Artists / Show detail /
  Discover) reads from the persisted cache, so it renders offline
  once warm-up has run.

Search is **not** in the warm-up scope — query-shaped results update
only when online. Discover feeds joined the warm-up walker on
2026-05-19 so the daily-digest deep-link into `/discover` renders
meaningfully on a cold offline open. The map screen uses cached
`shows.listForMap` + the native map provider's tile cache.

## When changing the app

- Touching `lib/cache/`, `lib/mutations/`, or anything that talks to
  SQLite? Add a unit test under `lib/__tests__/` — that scope is
  inside the 80% coverage gate.
- Adding a new mutation? Add it to the `PendingMutation` union in
  `lib/cache/outbox.ts`, extend the `switch` in `OfflineBridge`
  (`app/_layout.tsx`), add a label to `MUTATION_LABEL` in
  `components/PendingWritesDrawer.tsx`, and wrap the call site in
  `saveOrQueue`. It returns `{ status: 'queued' }` when the server can't be
  reached: show `queuedMessage(outcome)` and carry on, never "try again",
  or the user saves the same thing twice. It throws only when the server
  turned the write down. `runOptimisticMutation` is the older variant that
  rolls back and throws in both cases. The exhaustive `_exhaustive: never` in the
  dispatcher catches missing cases at compile time.
- Adding a new read query the user should see offline? Extend
  `warmCacheForOfflineUse` in `lib/cache/warmup.ts` and write the
  result into the same React Query cache key the screen reads from
  (tRPC-native shape if the screen uses `trpc.X.useQuery`, mobile-
  prefixed if it uses `useCachedQuery`). Write through the function's
  own `qc`: sign-out ends a run (`stopWarmups`), and that `qc` is what
  drops a reply that arrives too late.
- Touching a screen under `app/`? Layout-heavy RN code is excluded
  from coverage, but you should still walk it in the simulator. If
  the screen calls a new tRPC procedure or mutation, the helper in
  `lib/` should pick up unit coverage.
- Adding a new write path? It needs an outbox entry so the
  optimistic mutation survives a kill / cold start. Don't reintroduce
  the per-screen fake-DB shims that the post-M5 audit flagged — use
  `getCacheDatabase()` and `createOutbox(db, { ensureMigrations: true })`.
- Changing auth? Mirror `lib/__tests__/auth.test.ts` so the
  E2E-bypass guard stays watertight.
- Need an icon? Import it from `@/lib/icons`, and add it there (one
  deep import per icon) if it's new. Metro doesn't tree-shake, so the
  `lucide-react-native` barrel ships every icon (~2 MB, about 30% of the
  JS bundle before this rule); ESLint rejects barrel imports.
- Store builds (`preview-store`, `production`) set
  `SHOWBOOK_ANDROID_STORE_BUILD=1`, which makes `app.config.ts` build
  ARM ABIs only and skip Android `lintVital*` tasks. Emulator-facing
  builds (`preview`, `e2e`, mobile-e2e's local x86_64 build) don't set
  it, so they keep x86_64. No automated build runs Android lint any more
  (mobile-e2e already skipped it), so after bumping a native dependency
  run `./gradlew :app:lintRelease` locally from a prebuilt `android/`.

- R8 (code shrinking) stays off for Android release builds: SDK 58 turned
  it on by default, and `withR8Disabled` in `app.config.ts` turns it back
  off. It breaks reflection-only classes at runtime, in release builds
  only, so enable it as its own change, tested on a real phone.
- `react-native-draggable-flatlist` (lineup and setlist reordering) is
  unmaintained and patched in `patches/`: it called `InteractionManager`,
  which React Native 0.88 removed, and its lists use gesture-handler 3's
  `Legacy*` components, the 2.x behaviour it was written for.
- `babel-plugin-lazy-sqlite-extensions.js` rewrites one line of
  `expo-sqlite` as it is bundled: importing it read `bundledExtensions`,
  which on iOS loads every framework's `Info.plist` and froze the start for
  3 to 6 seconds on a simulator. Drop it once `expo-sqlite` stops reading
  that at import.
- Refs to host components use the instance types (`ScrollViewInstance`,
  `ViewInstance`, `TextInputInstance`) from `react-native`, not
  `useRef<ScrollView>`: React Native's strict TypeScript API (default
  since 0.87) makes the component name a function type.

## Headless web verification (Claude on the web)

The sandbox doesn't have iOS Simulator or a usable Android emulator, so
the inner-loop verification target is the Expo **web** bundle driven by
Playwright. Native-only modules are swapped at Metro resolve time via
`apps/mobile/web-shims/` (see `web-shims/README.md`) — they exist
**only** for the web bundle and never ship to iOS/Android.

```bash
pnpm mobile:web:build          # expo export --platform web (writes dist-web/)
pnpm mobile:web:test           # playwright test --config=playwright.config.ts
pnpm mobile:web:verify         # build + test
```

The Playwright config (`apps/mobile/playwright.config.ts`) launches a
dependency-free static server (`web-tests/serve.mjs`) against
`dist-web/`, then drives the bundle in a 390×844 Chromium viewport.
The smoke spec (`web-tests/smoke.spec.ts`) covers:
- App boots to the sign-in screen with no `pageerror` events.
- A pre-seeded session (written to `localStorage` via the
  `expo-secure-store` shim) routes past the auth gate into the tab
  shell.

When adding a new test, seed sessions via `page.addInitScript` writing
to `localStorage` keys prefixed with `secureStore::` — that namespace
is what `web-shims/expo-secure-store.js` reads from. The seed format
mirrors the Maestro flow: `showbook.auth.token`,
`showbook.auth.user` (JSON), and `showbook.auth.firstRunComplete`.

**What this loop is good for:** layout, navigation, signed-in/out
state, screen renders without throwing, tRPC hook wiring, optimistic
mutation visuals on the UI side. **What it isn't:** anything backed by
expo-sqlite (cache layer behaves as if empty), native maps,
camera/photo/library/location (all no-op'd), or the
Google OAuth round-trip (the `EXPO_PUBLIC_E2E_MODE=1` bypass is baked
into the web build).

**CI runs this suite and gates on it.** The `Mobile web tests` job in
`ci.yml` exports the bundle and runs every `web-tests/*.spec.ts` except the
capture-only ones (`*-screenshots.spec.ts`, `*-shots.spec.ts`), split over
two shards, when `apps/mobile`, `packages/shared`, `pnpm-lock.yaml`,
`.npmrc` or `ci.yml` changes (on `main`, since the last green run, unless
the PR's own run already tested the same files). Draft PRs skip it; marking
the PR ready runs it. A new spec joins the gate by existing, so keep assertions
out of files with those two suffixes. To run what CI runs:

```bash
pnpm mobile:web:build && cd apps/mobile && MOBILE_WEB_GATE=1 pnpm web:test
```

Mocks must answer like the server after a mutation (a watched id stays
watched), and a test must not tap while a cold-start warm-up fetch for the
same data is in flight; both have caused flakes.

The web loop is below the existing Maestro gate, not a replacement:
real e2e still runs on the Android emulator via
`.github/workflows/mobile-e2e.yml` whenever the PR carries the
`mobile-visual` label, and the full iOS flows are still the manual
`pnpm mobile:e2e:ios` step on the dev Mac. Use the web loop to iterate
fast; Maestro is the check on native behaviour.

## Known limitations

- **Push notifications are not yet delivered.** No screen offers them:
  the first-run step and the web toggle were removed so the app doesn't
  promise alerts it can't send, and `expo-notifications` came out of the
  build with them. The client permission prompt and the
  server side (Expo push token persistence + digest emission +
  deep-link routing) is the open follow-up tracked in the knowledge
  vault backlog (`brain/projects/showbook/plans/planned-improvements.md`).
