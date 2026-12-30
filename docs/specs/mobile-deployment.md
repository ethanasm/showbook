# Mobile deployment guide

How to (1) run the Showbook mobile app on your own iPhone during development
and (2) ship it to the App Store and Google Play. This is opinionated to the
state of `apps/mobile` today (Expo SDK 58, Expo Router, native Google OAuth
via `expo-auth-session`, `expo-secure-store`).

> Status: written 2026-05-01, updated 2026-12-30. The app is now
> feature-complete (M1–M6) and an EAS project + `eas.json` exist
> (`extra.eas.projectId` is wired). Real brand artwork (icon / adaptive
> icon / splash) is committed under `apps/mobile/assets/`. **`preview`
> (internal-distribution) builds are installed and running on a physical
> iOS and a physical Android device (one each)** — so the EAS project, the
> iOS ad-hoc provisioning / device registration, the Google OAuth client
> IDs, and the backend `/api/auth/mobile-token` audience are all proven
> end-to-end. Test builds go to TestFlight and Play internal testing.
> What remains before the first public submission is in the checklist
> at the bottom. The steps below are the path forward; the per-step
> notes call out what's already done.

---

## Operator runbook (concrete sequence)

The command-forward path from where the project is now to testers and the
stores. The Parts below carry the full detail and rationale; this is the
sequence you actually run. Bundle ID / package: `me.ethanasm.showbook`.

**Already done (one-time):** Expo/EAS login, Apple Developer Program, Play
Console account, the iOS/Android/web OAuth client IDs (in `eas.json`
`preview.env`), backend `GOOGLE_OAUTH_MOBILE_AUDIENCES`, brand assets, a
restricted Maps SDK for Android key (in `preview.env`, locked to the
package + EAS keystore **and** Play app-signing SHA-1s), and on-device
`preview` builds on iOS + Android.

**1 — Pre-flight (every build).**

```bash
pnpm mobile:typecheck && pnpm mobile:lint && pnpm mobile:test
# version: hands-off — the mobile-deploy workflow bumps app.config.ts
# automatically on the build path (see "Versioning" below). Only edit
# the version by hand for the deliberate 1.0.0 jump; the workflow
# detects the manual change and won't double-bump. EAS auto-bumps
# buildNumber/versionCode either way.
```

**2 — Beta to testers (no public release).** Uses the `preview-store`
profile, which inherits `preview.env` — so every `EXPO_PUBLIC_*` (incl. the
Maps key) is already baked in and you do **not** need the production env
vars from step 3 yet. It (and `production`) also sets
`SHOWBOOK_ANDROID_STORE_BUILD=1`, so the Android binary is built for ARM
ABIs only, without the release lint pass (see `app.config.ts`, "Store-build
trims"). On a local A/B (`bundleRelease`, warm caches) that took Gradle
from 220 s to 121 s and the AAB from 89 MB to 57 MB; EAS store builds were
~22 min, ~20 of it Gradle. Store builds no longer ship x86 libraries, so
x86 ChromeOS devices that can't translate ARM apps lose new installs and
upgrades (Play Console shows the "devices no longer supported" count on
upload), and no automated build runs Android lint any more.

```bash
# Android → Play internal testing
eas build  --profile preview-store --platform android
eas submit --profile preview-store --platform android --latest   # → Play 'internal' track

# iOS → TestFlight
eas build  --profile preview-store --platform ios
eas submit --profile preview-store --platform ios --latest       # first run prompts for an App Store Connect API key
```

Then add testers: Play Console → Testing → Internal testing → tester
emails + opt-in link; App Store Connect → TestFlight → Internal Testing →
up to 100 testers, no review.

> CI does this automatically: `.github/workflows/mobile-deploy.yml`
> runs the same `preview-store` build + submit pair on **both**
> platforms whenever a CI-green push to `main` touches a
> native-affecting path (or via the workflow_dispatch build mode) —
> pausing first at the `mobile-release` environment approval gate, so
> you decide with one click which builds actually reach the stores
> (see "Release approval gate" below). Android submits with the
> `PLAY_SERVICE_ACCOUNT_JSON` secret, iOS
> with the `ASC_API_KEY_P8` / `ASC_API_KEY_ID` / `ASC_API_KEY_ISSUER_ID`
> / `ASC_APP_ID` secrets — see the workflow header for setup. The
> manual commands above remain the fallback / first-run path (the
> first iOS store build must run interactively once so EAS can
> generate the App Store distribution certificate + provisioning
> profile).

**A new iOS capability needs one signing refresh.** Turning a capability on
for the App ID (Sign in with Apple, for example) makes the provisioning
profile EAS stored invalid, and CI builds can't log in to Apple to make a new
one, so they fail at signing. After the change is on `main`, and before
approving its release, run the iOS `eas build` command above once on a laptop
from an up-to-date `main`, log in to Apple when asked and accept the new
profile. CI reuses it from then on.

**3 — Production env: nothing to do.** The `production` profile extends
`preview` in `eas.json`, so it inherits the same `EXPO_PUBLIC_*` values
(public by design: they ship inside the app). An OTA `eas update` does not
read `eas.json`, so a production update still needs them in the shell.

**4 — Store release (production).** Prereqs: App Store Connect + Play app
records; legal URLs live (`/privacy`, `/terms`, `/account-deletion`) with
`LEGAL_CONTACT_EMAIL` in `.env.prod`; `SHOWBOOK_DEMO_ENABLED=1` so reviewers
can open "Try the demo".

GitHub → Actions → Mobile Deploy → Run workflow, with target `production`,
mode `build`, platform `all`. The version must already have been through
TestFlight and Play internal testing; the workflow checks. For the first
release, merge a PR that sets the version to `1.0.0`, approve its preview
release, then run this. By hand it is:

```bash
eas build  --profile production --platform all
eas submit --profile production --platform all --latest
```

- App Store Connect → new version → attach build → screenshots (iPhone 1206 × 2622 or 1179 × 2556, iPad 13" 2752 × 2064; `pnpm screenshots:store` makes them) → paste the review note from [`app-store-listing.md`](app-store-listing.md) into *App Review Information* → Submit for Review.
- Play Console → Production → open the draft release the workflow left → release notes → staged rollout (start 10–20%).

**5 — Ongoing.**

Mobile Deploy with target `production` and mode `update` ships JavaScript to
the public apps, no store review. Merges to `main` only update testers.

```bash
eas update --branch production --message "..."   # the same thing by hand
# native deps / app.config.ts / permissions changed → fresh build + submit (steps 1 + 4)
```

---

## Release approval gate (which builds actually ship)

Store submissions are **triggered automatically but released
deliberately** (decision D26 in `decisions.md`). The `release` job in
`.github/workflows/mobile-deploy.yml` — the path that bumps the
version, runs `eas build`, and submits to Play internal / TestFlight —
targets the **`mobile-release` GitHub environment**. With a required
reviewer configured on that environment, every build-path run pauses
*before any side effect* (no version bump, no `mobile-v*` tag, no EAS
build minutes, no store upload) until the pending deployment is
approved.

How a release actually happens, end to end:

1. A PR touching a native-affecting path merges to `main`; CI goes
   green; `mobile-deploy.yml`'s `plan` job routes the run to the
   `release` job.
2. GitHub marks the run **Waiting** and sends a "review pending
   deployments" notification — actionable from the run page, the
   notification email, or the GitHub mobile app.
3. **Approve** → the job resumes unattended: version bump + tag push,
   Android + iOS builds (in parallel on EAS), store submits. **Reject** (or let the 30-day
   review window lapse) → the run ends with zero side effects; the
   changes simply ride the next approved release, because the version
   scan and the binary contents are both range-based (everything on
   `main` since the last `mobile-v*` tag).

Notes and sharp edges:

- **The OTA path is deliberately NOT gated.** JS-only merges keep
  deploying continuously to the `preview` channel — that's how
  bugfixes reach installed builds in minutes. Gate native releases,
  not OTA. (The `ota` and `release` jobs hold separate concurrency
  groups so a release parked at the gate can never block later OTA
  deploys.)
- **One-time setup (the gate is fail-open until you do this):**
  GitHub auto-creates the `mobile-release` environment with no
  protection rules the first time the job runs, which behaves exactly
  like the old ungated deploy. Arm it: repo **Settings → Environments
  → mobile-release → check "Required reviewers" → add yourself →
  Save protection rules**. (You can also create the environment ahead
  of the first run from the same page.)
- The `workflow_dispatch` build mode passes through the same gate; by
  default you can approve your own dispatch (enable the environment's
  "prevent self-review" if that ever matters).
- A run still **waiting** for approval when a newer native merge lands
  may be superseded/cancelled by the newer run's concurrency slot —
  intended: the newest run's binary carries every commit the stale one
  would have. An already-approved, in-flight build is never cancelled
  (`cancel-in-progress: false`).
- Approval here means "upload to the **preview** tracks" (Play
  internal testing / TestFlight internal testing) — it is not a public
  store release. The eventual `production` pipeline should get its own
  environment + gate when it's wired up.

---

## Versioning (decision D25 in `decisions.md`)

Plain numeric SemVer in `app.config.ts` — **no pre-release suffixes**:
`1.0.0-beta.1` is not a valid iOS `CFBundleShortVersionString` (Apple
accepts at most three period-separated integers) and would fail the
App Store Connect upload.

- **Beta era (now):** every `preview-store` build stays on the
  `0.MINOR.PATCH` line — MINOR for a feature batch, PATCH for a
  fix-only build. The 0.x line *is* the beta marker.
- **`1.0.0`** is the first `production`-profile store submission.
- **After 1.0:** "beta" becomes a distribution property, not a version
  property — a `1.x` build hits TestFlight / Play internal first, and
  the same artifact is promoted to public. The `preview` vs
  `production` update channels keep the OTA streams apart.
- **Build number** (`build 7` on the device today) is EAS's
  auto-incremented counter (`appVersionSource: "remote"` +
  `autoIncrement`) — monotonic per platform, never reset, never set by
  hand, no meaning beyond "newer upload".
- **When to bump:** any native change (SDK, native dep,
  `app.config.ts`, permissions) MUST bump the version —
  `runtimeVersion: { policy: 'appVersion' }` derives the OTA runtime
  from it, so the bump is what stops old binaries from accepting
  incompatible bundles (the 0.1.0 → 0.1.1 SDK-56 lesson). JS-only
  releases ship via `eas update` **without** a bump; bumping for an
  OTA-only release would target a runtime no installed binary has.

**Bumping is automated.** The `mobile-deploy.yml` workflow owns it on
the build path (and only there — the OTA path never bumps, per the
rule above):

- After the `mobile-release` approval gate clears and before
  `eas build`, the workflow runs
  `scripts/bump-mobile-version.mjs`, commits the new version back to
  `main` (`chore(release): mobile vX.Y.Z [skip ci]`), tags it
  `mobile-vX.Y.Z`, pushes, then builds. The tag history doubles as the
  release log — and because the bump sits behind the gate, a rejected
  release leaves no commit and no tag.
- **Minor vs patch** comes from a conventional-commit scan of the
  squash-merge subjects on `main` since the last `mobile-v*` tag
  (everything in that range rides the new binary, including changes
  already OTA-shipped under the old version): any `feat:` /
  `feat(scope):` subject → minor; a breaking marker (`type!:`) →
  major, which maps to minor while we're pre-1.0 (D25); anything
  unprefixed → patch. **Prefix feature PR titles with `feat:`** —
  squash-merge makes the PR title the commit subject the scan reads.
  An unprefixed feature ships as a patch bump, which is harmless but
  loses the signal.
- The `workflow_dispatch` build mode has a `bump` input
  (`auto`/`patch`/`minor`/`none`) to override the scan; `none` ships
  whatever version is already in `app.config.ts`.
- A **manual** version edit in the triggering merge (e.g. the 1.0.0
  jump) is detected and respected — the workflow ships it without
  bumping again, and tags it `mobile-vX.Y.Z` like an automatic one.
- **An Expo SDK upgrade bumps the version in its own PR** (0.9.0 came with
  SDK 58). The automatic bump runs only after approval, and until then a
  later JS-only merge would publish the new SDK's bundle under the old
  runtime, to phones still on the old SDK. Pick minor or patch by the same
  scan rule.
- **The bump-back push must get past `main`'s required-PR rule** (it
  rejected the first bump run, 2026-06-11, GH006), and the built-in
  **github-actions app cannot be added to a ruleset bypass list** — a
  known GitHub limitation; the bypass picker only offers roles, teams,
  deploy keys, and *installed* GitHub Apps. The protection must be a
  repository ruleset (classic branch protection has no deploy-key/app
  bypass at all), and then, in preference order:
  1. **Deploy-key bypass (recommended — no expiry):** check **Deploy
     keys** in the ruleset's bypass list; generate a key
     (`ssh-keygen -t ed25519 -f showbook-release -N ""`), add the
     public half as a repo deploy key **with write access** (Settings
     → Deploy keys), and save the private half as the
     `RELEASE_DEPLOY_KEY` secret. The workflow's checkout switches the
     remote to SSH when that secret is set, so the bump push
     authenticates as the deploy key and bypasses the rule.
  2. **`RELEASE_PUSH_TOKEN` secret:** a fine-grained PAT scoped to
     this repo with Contents read/write, from an actor on the bypass
     list (e.g. check the **Repository admin** role and mint the PAT
     yourself). PATs expire; rotation is on you.
  3. A custom GitHub App installed on the repo can also sit on the
     bypass list, but the workflow would need an
     `actions/create-github-app-token` step to use it — not wired;
     reach for it only if deploy keys are ever disallowed.

  Bypass entries must be set to **Always**, not "For pull requests
  only". Deploy-key and PAT pushes DO trigger workflows — the
  `[skip ci]` in the bump commit message suppresses CI, and the
  deploy itself only runs off CI completion or manual dispatch, so
  the bump can't loop either workflow.
- The commit and tag are pushed with `--atomic`, so a rejected push
  can't leave an orphan `mobile-v*` tag (the first bump run did
  exactly that — the tag ref was accepted before branch protection
  rejected `main`). A protection rejection fails the job immediately
  with the remedy in the error message; only genuine push races are
  retried (rebase + re-push, 3 attempts).

---

## Prerequisites (one-time, both platforms)

**Accounts and tooling**

- Apple Developer Program membership — **$99/year**, sign up at
  <https://developer.apple.com/programs/>. Approval takes a few hours to a
  few days. Required for both ad-hoc device installs (free 7-day profiles
  aside) and App Store submission.
- Google Play Console account — **$25 one-time**, sign up at
  <https://play.google.com/console/signup>.
- macOS with Xcode 15+ installed (only required if you want local iOS
  builds; EAS Build in the cloud removes this requirement).
- `pnpm install` at repo root (already wired up by the session-start hook).
- Expo account: `pnpm dlx expo login` (free tier is fine to start).
- EAS CLI: `pnpm dlx eas-cli login` (we'll use EAS Build to avoid having
  to maintain a local Xcode + Android Studio toolchain).

**Backend prerequisites**

Before either dev or prod builds talk to your backend you need:

1. `EXPO_PUBLIC_API_URL` pointing at a reachable backend. For dev that
   can be your laptop over `expo start --tunnel`; for prod it's the
   Cloudflare Tunnel hostname documented in
   `docs/specs/infrastructure.md`.
2. Google OAuth client IDs created in Google Cloud Console:
   - **iOS** client (type: iOS) with bundle ID `me.ethanasm.showbook`.
   - **Android** client (type: Android) with package `me.ethanasm.showbook`
     and the SHA-1 of the signing cert (EAS prints this after the first
     Android build).
3. The backend's `GOOGLE_OAUTH_MOBILE_AUDIENCES` env var set to the
   comma-separated list of those two client IDs, so
   `/api/auth/mobile-token` accepts the ID tokens the app mints. See
   `apps/mobile/README.md`.

**App identity (already set in `app.config.ts`)**

- Bundle ID / package: `me.ethanasm.showbook`
- Slug: `showbook`
- Display name: `Showbook`

These are what App Store Connect and Google Play will key off of, so
**don't change them after the first store submission** — once the
bundle ID is registered to a Showbook app record, it can't be reused.

---

## Part 1 — Run on your own iPhone (dev)

You have two options. Pick (B) if you ever want to test push
notifications, deep linking from outside Expo Go, or anything that needs
custom native code; pick (A) for a 60-second smoke test.

### Option A — Expo Go (fastest, limited)

Expo Go is Apple's hosted Expo runtime; it runs your JS bundle inside
their pre-built shell. Caveat: any native module we add that Expo Go
doesn't ship will silently no-op. Fine for UI work, not fine for auth
end-to-end.

1. Install **Expo Go** from the App Store on your iPhone.
2. Make sure your phone and laptop are on the same Wi-Fi (or use
   `--tunnel`).
3. From the repo root:
   ```bash
   pnpm --filter mobile start
   # or, if Wi-Fi is flaky / you're tethered:
   pnpm --filter mobile exec expo start --tunnel
   ```
4. Scan the QR code in the terminal with the iPhone Camera app. It will
   open Expo Go and load the bundle.

### Option B — Dev client on a physical device (recommended)

A dev client is a custom build of the app that includes our exact native
modules, but loads JS over the Metro bundler the same way Expo Go does.
This is the build you'll iterate on day-to-day.

**One-time setup**

1. Add the dev-client package and an `eas.json`:
   ```bash
   pnpm --filter mobile add expo-dev-client
   pnpm --filter mobile exec eas init        # creates the EAS project, writes projectId into app.config.ts extra.eas
   pnpm --filter mobile exec eas build:configure
   ```
   `eas build:configure` writes `apps/mobile/eas.json` with three
   profiles: `development`, `preview`, `production`. Confirm the
   `development` profile has `"developmentClient": true` and
   `"distribution": "internal"`.

2. Register your iPhone's UDID with Apple:
   ```bash
   pnpm --filter mobile exec eas device:create
   ```
   This opens a URL on your phone that installs an ad-hoc provisioning
   profile. Apple caps you at 100 device slots per year per
   bundle ID — fine for personal testing.

**Each time you change native deps (or first build)**

```bash
pnpm --filter mobile exec eas build --profile development --platform ios
```

EAS builds in the cloud (~15 min first time, ~5 min cached). When it
finishes it prints an install URL — open that on the iPhone in Safari,
install the dev client, trust the developer profile in
**Settings → General → VPN & Device Management**.

**Day-to-day loop**

```bash
pnpm --filter mobile start --dev-client
```

Open the installed Showbook dev client on the iPhone, point it at the
Metro URL printed in the terminal (or scan the QR), and you're iterating
with hot reload. You only need a fresh `eas build` when `package.json`
native deps or `app.config.ts` plugins change — pure JS edits don't
require a rebuild.

**TestFlight as a dev distribution channel**

Once you're past M1 and want to hand a build to a friend, the easiest
path is to skip ad-hoc provisioning entirely and ship a TestFlight
build (see Part 2 — TestFlight is the same artifact whether you call
it "internal testing" or "the path to App Store").

---

## Part 2 — Ship to the App Store (iOS)

### 2.1 Brand assets (done)

Real artwork is already committed under `apps/mobile/assets/` and wired
through `app.config.ts` (the gold-ticket BrandMark — source SVG + render
script live under `assets/logo-mocks/`):

- `icon.png` — 1024×1024, **no alpha** (RGB), `#0C0C0C` background baked
  in. Apple rejects icons with alpha / non-1024², so keep it RGB.
- `adaptive-icon.png` — 1024×1024 RGBA foreground composited over
  `android.adaptiveIcon.backgroundColor` (`#0C0C0C`).
- `splash.png` — 1080×1180 centered mark. Note the native splash is
  deliberately image-less black (see the `expo-splash-screen` plugin in
  `app.config.ts`); the visible logo is the JS `<BrandSplash/>`.

No action needed here — this section is kept as a record of the asset
contract. If you re-render the masters, preserve those formats.

### 2.2 Create the App Store Connect record

1. Go to <https://appstoreconnect.apple.com> → My Apps → +.
2. Bundle ID: `me.ethanasm.showbook` (must match `app.config.ts`).
3. SKU: `showbook-ios` (any unique string).
4. Fill in: name, subtitle, primary category (suggest "Lifestyle" or
   "Entertainment"), age rating questionnaire, privacy policy URL,
   support URL, marketing URL (optional).
5. App Privacy: declare the data we collect — at minimum *Email
   Address* and *User ID* (linked to identity, used for app
   functionality). If you ship analytics later, declare it.
6. Encryption: select "uses only standard encryption" (HTTPS counts);
   that avoids the export-compliance review.

### 2.3 Build a release artifact

```bash
pnpm --filter mobile exec eas build --profile production --platform ios
```

EAS will:

- Generate a Distribution certificate and an App Store provisioning
  profile (it asks once, then caches in EAS).
- Bump the iOS `buildNumber` automatically (set
  `"autoIncrement": true` in the `production` profile of `eas.json`).
- Produce a signed `.ipa`.

### 2.4 Submit to TestFlight (and then App Store)

```bash
pnpm --filter mobile exec eas submit --profile production --platform ios --latest
```

This uploads the `.ipa` to App Store Connect via the API. Apple's
processing takes 10–30 min, after which the build shows up under
**TestFlight**:

- **Internal testing** (up to 100 of your own team) — no review,
  available within minutes.
- **External testing** (up to 10 000 testers) — requires a one-time
  beta review (~24 h).

When you're ready for the real submission:

1. In App Store Connect, on the app's *App Store* tab, create a new
   version, attach the build from TestFlight, fill in screenshots
   (iPhone 1206 × 2622 or 1179 × 2556, and iPad 13" if `supportsTablet` is true — currently it
   is), description, keywords, what's new.
2. Click **Submit for Review**. Apple's median review time is ~24–48 h.
   Common rejection reasons for an app like this: broken sign-in for
   the reviewer (the app has a demo that needs no account; paste the
   review note from [`app-store-listing.md`](app-store-listing.md) into
   *App Review Information*), insufficient privacy policy.

---

## Part 3 — Ship to Google Play (Android)

### 3.1 Create the Play Console app

1. <https://play.google.com/console> → Create app.
2. Default language, app name "Showbook", type "App", free.
3. Complete the *App content* checklist: privacy policy URL, ads
   declaration, content rating questionnaire, target audience, data
   safety form (mirrors Apple's privacy declarations — email + user ID
   for app functionality).

### Android Maps key (do this before the `.aab` build)

The Map tab uses Google Maps on Android (`react-native-maps` →
`PROVIDER_GOOGLE`), which needs a **Maps SDK for Android** key baked into
the build. iOS uses Apple Maps and needs no key.

**Committing a *restricted* key to `eas.json` `preview.env` is fine** —
same posture as the OAuth client IDs already there. A Maps key isn't a
secret: it ships inside the APK/AAB, so anyone can extract it. Security
comes from restrictions, not from hiding it. Lock it down *before* you
commit.

1. Google Cloud Console → the project you already use for Places/OAuth.
   Confirm **billing is enabled** (Maps requires it even within the free
   monthly credit).
2. **APIs & Services → Library → enable "Maps SDK for Android"** (distinct
   from Places / Maps SDK for iOS).
3. **Credentials → Create credentials → API key** (you get an `AIza…`).
4. Edit the key → **Application restrictions → Android apps**, add **two**
   package + SHA-1 entries:
   - `me.ethanasm.showbook` + the **EAS keystore SHA-1**
     (`eas credentials -p android` → the profile's keystore shows it).
   - `me.ethanasm.showbook` + the **Play app-signing SHA-1** (Play Console
     → your app → Test and release → App integrity → App signing). Play
     re-signs the app, so without this the map breaks once delivered
     through Play. One key can hold multiple package+SHA-1 entries.
5. **API restrictions → Restrict key → Maps SDK for Android** only. Save.
6. Provide it to the build: `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` in `eas.json`
   `preview.env` (`production` inherits it). **Rebuild** — the key is baked at build time, so an OTA
   `eas update` won't apply it.

A restriction mismatch fails **silently** (blank gray map, no error), so
if the map is blank with the key present, re-check the SHA-1s. A key
that's *absent from the manifest* entirely is louder: the Google Maps
SDK **crashes the app** when the Map tab's MapView initialises. On Expo
SDK 56 the env var reaches the manifest only via the `react-native-maps`
plugin's `androidGoogleMapsApiKey` prop in `app.config.ts` —
`android.config.googleMaps.apiKey` is no longer read by prebuild, and the
plugin listed without props strips the meta-data
(`apps/mobile/lib/__tests__/maps-config.test.ts` pins the wiring).

### 3.2 Build an `.aab`

```bash
pnpm --filter mobile exec eas build --profile production --platform android
```

The first time, EAS will offer to generate an upload keystore and store
it server-side — accept. (If you ever need to migrate off EAS, you can
download the keystore later; do not lose it, Google won't let you
re-upload under the same package name with a different key.)

After the first build finishes, EAS prints the SHA-1 of the upload
key. **Add that SHA-1 to your Android OAuth client in Google Cloud
Console** so production sign-in works.

### 3.3 Submit

```bash
pnpm --filter mobile exec eas submit --profile production --platform android --latest
```

This uploads the `.aab` to Play Console. From there:

1. Promote the build through tracks: **Internal testing** → **Closed
   testing** → **Open testing** → **Production**. Internal testing is
   instantaneous; production review takes a few days the first time
   (because it's a new app), then hours for updates.
2. On the *Production* track, fill in the release notes and roll out.
   Default to a **staged rollout** (start at 10–20 %) so you can halt
   if something breaks.

---

## Beta (TestFlight + Play internal testing)

"Beta" here means getting the app to real testers **without** a full public
store release. It's a subset of Part 2 / Part 3 — same artifacts, fewer
review gates:

- **iOS — TestFlight internal testing.** Build the `production` (or
  `preview-store`) profile, `eas submit` to App Store Connect, then add
  testers under TestFlight → Internal Testing (up to 100, no Apple review,
  live within minutes). External testing (up to 10 000) needs a one-time
  ~24 h beta review. The Map tab uses Apple Maps on iOS, so no Maps key is
  required for the iOS beta.
- **Android — Play internal testing.** Build `preview-store` (app-bundle)
  and `eas submit --profile preview-store --platform android` (its submit
  config targets the `internal` track). Internal testing is instantaneous.
  The Android Map tab needs `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` wired into the
  build (see the checklist) or it renders blank.
- **No push notifications.** Nothing in the app offers them, because the server
  can't send any yet.

Both beta tracks share the same backend prerequisites as production:
`GOOGLE_OAUTH_MOBILE_AUDIENCES` set on the backend, and the backend
reachable at the `EXPO_PUBLIC_API_URL` baked into the build.

## Ongoing release workflow

Once both stores have at least one approved version, the steady-state
loop is:

```bash
# bump JS-only? Use OTA updates and skip the stores entirely:
pnpm --filter mobile exec eas update --branch production --message "Fix copy on Add screen"

# bump native deps or app.config.ts? Cut new store builds:
pnpm --filter mobile exec eas build --profile production --platform all
pnpm --filter mobile exec eas submit --profile production --platform all --latest
```

OTA updates (`eas update`) ship JS/asset changes to already-installed
copies in seconds and don't require a store review. Anything that
touches `package.json` native deps, `app.config.ts` plugins, or
permissions strings does require a new store build.

Bump `version` in `app.config.ts` for each user-visible release; EAS
auto-bumps `ios.buildNumber` and `android.versionCode` if you set
`"autoIncrement": true` in the production profile.

---

## Checklist before the first submission

- [x] **`preview` internal builds installed + running on a physical iOS
      and a physical Android device** (one each) — proves the EAS project,
      iOS ad-hoc provisioning / device registration, and Android APK install.
- [x] Apple Developer Program active (required for the on-device iOS
      internal / ad-hoc build).
- [x] Google Play Console account active. *(eas.json's `preview-store`
      submit config already targets the Play `internal` track via
      `play-service-account.json`.)*
- [x] iOS + Android OAuth client IDs created in Google Cloud Console
      (inlined in `eas.json` `preview.env`; native sign-in works on-device).
- [x] Backend `GOOGLE_OAUTH_MOBILE_AUDIENCES` set in `.env.prod`, backend
      redeployed. *(Proven: sign-in succeeds on the preview builds against
      `https://showbook.ethanasm.me`.)*
- [x] `apps/mobile/assets/icon.png`, `splash.png`, `adaptive-icon.png`
      are real brand artwork (see § 2.1).
- [x] `apps/mobile/eas.json` exists with a `production` profile and
      `autoIncrement: true`.
- [x] `production` EAS profile resolves the required client env: it
      extends `preview`, which holds all five `EXPO_PUBLIC_*` values.
- [x] Map tab on Android (preview): `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` is
      wired into `eas.json` `preview.env` (inherited by `preview-store`) —
      a *restricted* "Maps SDK for Android" key (Application restriction:
      package `me.ethanasm.showbook` + EAS keystore SHA-1; API restriction:
      Maps SDK for Android only; a *separate* key from the backend
      `GOOGLE_PLACES_API_KEY`). `preview` / `preview-store` Android builds
      now render the map after a rebuild. iOS uses Apple Maps (`map.tsx`
      picks `PROVIDER_DEFAULT`) and needs no key.
- [x] Play app-signing SHA-1 added to the restricted Maps key — covers
      Play-delivered Android installs (Play re-signs the app, so the EAS
      keystore SHA-1 alone wouldn't).
- [x] Legal pages reachable at public URLs: `/privacy`, `/terms` and
      `/account-deletion` on `https://showbook.ethanasm.me`. They live
      under `apps/web/app/(public)/`; the contact address is env-driven —
      set `LEGAL_CONTACT_EMAIL` (and `LEGAL_GOVERNING_LAW`) in `.env.prod`
      so the pages show a real inbox instead of generic wording. *(Checked 2026-12-30: all three load
      signed out and the privacy page shows a contact address.)*
- [ ] Legal URLs pasted into both consoles (Google Play *requires* the
      data-deletion URL). Apple also wants a support URL.
- [x] App Store Connect + Play Console app records created with bundle
      ID `me.ethanasm.showbook`. *(Test builds go to both.)*
- [x] A way in for Apple's reviewer: "Try the demo" on the sign-in screen
      opens a shared read-only account, on in production, so no demo Google
      account is needed. The review note is in
      [`app-store-listing.md`](app-store-listing.md).
- [ ] Store forms filled in: App Privacy and age rating (§ 2.2), Play's
      *App content* forms (§ 3.1).
- [ ] Listing copy and screenshots in both consoles.
- [ ] Version `1.0.0` merged, its preview release approved, then the
      production build run (runbook step 4).
