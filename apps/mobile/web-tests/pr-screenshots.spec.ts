import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { daysFromToday } from './fixture-dates';

// Visual capture for PRs that touch mobile UI. Renders the empty-state
// screens (which exercise the new design-system primitives — StackedCards,
// EmptyStateHero, GlowBackdrop, GradientEmphasis, monogram fallback
// RemoteImage on cards) at the mobile viewport (390×844 @ 2x = 780×1688)
// and writes a PNG per route into ./web-tests/.screenshots/.
//
// This spec is invoked by the pr-screenshots skill, not by the standard
// `pnpm mobile:web:test` run. The output directory is gitignored.

const TEST_SESSION = {
  token: 'pr-screenshots-token',
  user: {
    id: 'pr-screenshots-user',
    email: 'screenshots@showbook.dev',
    name: 'Screenshot Shim',
    image: null,
  },
};

const OUT_DIR = join(__dirname, '.screenshots');

interface RouteSpec {
  name: string;
  path: string;
  /** Regex to wait on before capturing. */
  ready: RegExp;
  /** Skip the auth-seed init script (used for the signed-out sign-in screen). */
  skipAuthSeed?: boolean;
  /** Per-procedure tRPC stubs. Keys are procedure paths
   *  (e.g. "songs.byId"). Values are the raw `data.json` payload. */
  trpcStubs?: Record<string, unknown>;
  /** When true, scroll the page (and any inner RN Web ScrollView) to
   *  the bottom before snapshotting. Use for screens whose visible
   *  delta is below the fold on the 390×844 viewport. */
  scrollToBottom?: boolean;
}

const ROUTES: RouteSpec[] = [
  // Sign-in screen — captures the StackedCards swap from flat to crooked.
  // The route is auth-gated upstream; skipping the auth seed routes us to
  // the sign-in screen directly.
  {
    name: '00-signin',
    path: '/',
    ready: /Sign in with Google/i,
    skipAuthSeed: true,
  },
  // Empty-state coverage (carries over from PR #250 visual review).
  { name: '01-home', path: '/', ready: /Build your\s*showbook/i },
  // Populated Home — exercises the hero show card, avatar-bearing rows,
  // and the personalised greeting + stat strip. Photo URLs are set so
  // the hero card and avatars try a fetch; the screenshot sandbox has
  // no outbound, so RemoteImage's kind-coloured monogram fallback
  // takes over visually. That's the same code path real users hit when
  // performer.imageUrl is missing, so the screenshot is representative.
  {
    name: '01b-home-populated',
    path: '/',
    ready: /recently attended/i,
    trpcStubs: {
      'shows.list': [
        {
          id: 'sb-screenshot-hero',
          userId: 'pr-screenshots-user',
          kind: 'concert',
          state: 'ticketed',
          date: daysFromToday(14),
          seat: 'GA · Floor',
          pricePaid: '65',
          ticketCount: 1,
          productionName: null,
          notes: null,
          rating: null,
          source: 'manual',
          ticketmasterId: null,
          createdAt: '2026-05-01T18:00:00.000Z',
          updatedAt: '2026-05-01T18:00:00.000Z',
          venue: {
            id: 'sb-venue-fox',
            name: 'Fox Theater — Oakland',
            city: 'Oakland',
            stateRegion: 'CA',
            country: 'US',
            lat: 37.808,
            lng: -122.272,
            googlePlaceId: null,
            photoUrl: null,
          },
          showPerformers: [
            {
              showId: 'sb-screenshot-hero',
              performerId: 'sb-performer-tldp',
              role: 'headliner',
              sortOrder: 0,
              performer: {
                id: 'sb-performer-tldp',
                name: 'The Last Dinner Party',
                imageUrl: 'https://i.scdn.co/image/ab6761610000e5eb1234567890abcdef00000001',
              },
            },
          ],
        },
        {
          id: 'sb-screenshot-up-1',
          userId: 'pr-screenshots-user',
          kind: 'concert',
          state: 'ticketed',
          date: daysFromToday(60),
          seat: null,
          pricePaid: null,
          ticketCount: 1,
          productionName: null,
          notes: null,
          rating: null,
          source: 'manual',
          ticketmasterId: null,
          createdAt: '2026-04-20T12:00:00.000Z',
          updatedAt: '2026-04-20T12:00:00.000Z',
          venue: {
            id: 'sb-venue-fox',
            name: 'Fox Theater — Oakland',
            city: 'Oakland',
            stateRegion: 'CA',
            country: 'US',
            lat: 37.808,
            lng: -122.272,
            googlePlaceId: null,
            photoUrl: null,
          },
          showPerformers: [
            {
              showId: 'sb-screenshot-up-1',
              performerId: 'sb-performer-pp',
              role: 'headliner',
              sortOrder: 0,
              performer: {
                id: 'sb-performer-pp',
                name: 'Passion Pit',
                imageUrl: 'https://i.scdn.co/image/ab6761610000e5eb1234567890abcdef00000002',
              },
            },
          ],
        },
        {
          id: 'sb-screenshot-up-2',
          userId: 'pr-screenshots-user',
          kind: 'concert',
          state: 'ticketed',
          date: daysFromToday(90),
          seat: null,
          pricePaid: null,
          ticketCount: 1,
          productionName: null,
          notes: null,
          rating: null,
          source: 'manual',
          ticketmasterId: null,
          createdAt: '2026-04-22T12:00:00.000Z',
          updatedAt: '2026-04-22T12:00:00.000Z',
          venue: {
            id: 'sb-venue-greek',
            name: 'Greek Theatre Berkeley',
            city: 'Berkeley',
            stateRegion: 'CA',
            country: 'US',
            lat: 37.873,
            lng: -122.254,
            googlePlaceId: null,
            photoUrl: null,
          },
          showPerformers: [
            {
              showId: 'sb-screenshot-up-2',
              performerId: 'sb-performer-bl',
              role: 'headliner',
              sortOrder: 0,
              performer: {
                id: 'sb-performer-bl',
                name: 'Bleachers',
                imageUrl: 'https://i.scdn.co/image/ab6761610000e5eb1234567890abcdef00000003',
              },
            },
          ],
        },
        {
          id: 'sb-screenshot-past-1',
          userId: 'pr-screenshots-user',
          kind: 'concert',
          state: 'past',
          date: '2026-05-09',
          seat: null,
          pricePaid: null,
          ticketCount: 1,
          productionName: null,
          notes: null,
          rating: null,
          source: 'manual',
          ticketmasterId: null,
          createdAt: '2026-05-09T12:00:00.000Z',
          updatedAt: '2026-05-09T12:00:00.000Z',
          venue: {
            id: 'sb-venue-sphere',
            name: 'Sphere at The Venetian Resort',
            city: 'Las Vegas',
            stateRegion: 'NV',
            country: 'US',
            lat: 36.121,
            lng: -115.169,
            googlePlaceId: null,
            photoUrl: null,
          },
          showPerformers: [
            {
              showId: 'sb-screenshot-past-1',
              performerId: 'sb-performer-nd',
              role: 'headliner',
              sortOrder: 0,
              performer: {
                id: 'sb-performer-nd',
                name: 'No Doubt',
                imageUrl: 'https://i.scdn.co/image/ab6761610000e5eb1234567890abcdef00000004',
              },
            },
          ],
        },
        {
          id: 'sb-screenshot-past-2',
          userId: 'pr-screenshots-user',
          kind: 'comedy',
          state: 'past',
          date: '2026-04-26',
          seat: null,
          pricePaid: null,
          ticketCount: 1,
          productionName: null,
          notes: null,
          rating: null,
          source: 'manual',
          ticketmasterId: null,
          createdAt: '2026-04-26T12:00:00.000Z',
          updatedAt: '2026-04-26T12:00:00.000Z',
          venue: {
            id: 'sb-venue-castro',
            name: 'The Castro Theatre',
            city: 'San Francisco',
            stateRegion: 'CA',
            country: 'US',
            lat: 37.762,
            lng: -122.435,
            googlePlaceId: null,
            photoUrl: null,
          },
          showPerformers: [
            {
              showId: 'sb-screenshot-past-2',
              performerId: 'sb-performer-jk',
              role: 'headliner',
              sortOrder: 0,
              performer: {
                id: 'sb-performer-jk',
                name: 'Jessica Kirson',
                imageUrl: 'https://i.scdn.co/image/ab6761610000e5eb1234567890abcdef00000005',
              },
            },
          ],
        },
      ],
    },
  },
  { name: '02-shows-empty', path: '/shows', ready: /Log your first show/i },
  { name: '03-artists-empty', path: '/artists', ready: /Build your lineup/i },
  { name: '04-venues-empty', path: '/venues', ready: /Map your stages/i },
  { name: '05-discover-empty', path: '/discover', ready: /Follow a venue|A queue of what's next/i },
  // New feature: festival poster splash. Idle state pre-pick is enough to
  // demo the entry point — picking an image requires a real OS picker.
  {
    name: '06-festival-poster',
    path: '/add/festival-poster',
    ready: /Read a poster, get the lineup/i,
  },
  // New feature: Spotify import affordance on the integrations screen.
  // Stub the connection-status query to "connected" so the picker CTA
  // renders instead of the disconnected splash.
  {
    name: '07-spotify-import',
    path: '/integrations/spotify',
    ready: /Choose artists to follow/i,
    trpcStubs: {
      'spotify.connectionStatus': {
        connected: true,
        enabled: true,
        displayName: 'Screenshot Shim',
        product: 'premium',
        spotifyUserId: 'shim',
      },
      // The screen needs the account's Spotify switch.
      'account.access': { gmail: true, spotify: true },
    },
  },
  // Me tab — covers the Recent-Activity-removal + version-footer cleanup.
  // Both deltas sit below the fold on a 390×844 viewport, so scroll the
  // inner ScrollView to the bottom before snapshotting.
  {
    name: '09-me-tab',
    path: '/me',
    ready: /Your stuff/i,
    scrollToBottom: true,
    trpcStubs: {
      'preferences.get': {
        regions: [],
        notifications: { email: false, push: false },
        emailDigest: { enabled: false },
      },
      'spotify.connectionStatus': { connected: false, enabled: true },
      'account.access': { gmail: true, spotify: true },
    },
  },
  // First-run Gmail step — covers the "Connect Gmail → Got it" rewrite
  // so the CTA no longer promises an OAuth flow we haven't built.
  {
    name: '10-first-run-gmail',
    path: '/(auth)/first-run/gmail',
    ready: /Pull in past tickets|Got it/i,
    skipAuthSeed: true,
  },
  // Upload screen — covers the dual Camera / Photo-library chooser. The
  // web shim returns `canceled: true` from the auto-pick on mount so the
  // empty state renders.
  {
    name: '11-upload-chooser',
    path: '/show/screenshot-show/upload',
    ready: /Add a photo or video|Take photo/i,
  },
  // New feature: songs detail. Stub `songs.byId` with a representative
  // history so the hero + stat row + timeline all populate.
  {
    name: '08-songs-detail',
    path: '/songs/screenshot-song',
    ready: /YOUR TIMELINE|live history|Song · You Heard Live/i,
    trpcStubs: {
      'songs.byId': {
        song: {
          id: 'screenshot-song',
          title: 'Motion Sickness',
          performerId: 'screenshot-performer',
          performerName: 'Phoebe Bridgers',
          spotifyTrackId: null,
          firstKnownPerformance: '2018-09-12',
        },
        timesHeard: 3,
        firstHeard: {
          showId: 'screenshot-show-a',
          date: '2018-09-12',
          venueName: 'Bowery Ballroom',
          venueCity: 'New York',
        },
        lastHeard: {
          showId: 'screenshot-show-c',
          date: '2024-05-04',
          venueName: 'Madison Square Garden',
          venueCity: 'New York',
        },
        timeline: [
          {
            showId: 'screenshot-show-a',
            date: '2018-09-12',
            sectionIndex: 0,
            songIndex: 4,
            isEncore: false,
            role: 'core',
            venueName: 'Bowery Ballroom',
            venueCity: 'New York',
          },
          {
            showId: 'screenshot-show-b',
            date: '2022-07-19',
            sectionIndex: 0,
            songIndex: 12,
            isEncore: false,
            role: 'core',
            venueName: 'Forest Hills Stadium',
            venueCity: 'Queens',
          },
          {
            showId: 'screenshot-show-c',
            date: '2024-05-04',
            sectionIndex: 1,
            songIndex: 1,
            isEncore: true,
            role: 'encore',
            venueName: 'Madison Square Garden',
            venueCity: 'New York',
          },
        ],
        rarity: { corpusHits: 14, corpusTotal: 22, fractionPct: 64 },
      },
    },
  },
  // Show detail — modernized title section (full-bleed venue photo hero
  // with floating chrome, eyebrow + state pill, kind chip + serif title
  // + venue line). Stub a watching festival so the WATCHING pill renders.
  {
    name: '12-show-detail-festival',
    path: '/show/screenshot-show-festival',
    ready: /Bottlerock|FESTIVAL/i,
    trpcStubs: {
      'shows.detail': {
        id: 'screenshot-show-festival',
        userId: 'pr-screenshots-user',
        kind: 'festival',
        state: 'watching',
        date: daysFromToday(30),
        seat: null,
        pricePaid: null,
        ticketCount: 1,
        productionName: 'Bottlerock',
        tourName: null,
        notes: null,
        rating: null,
        source: 'manual',
        ticketmasterId: null,
        ticketUrl: null,
        createdAt: '2026-04-01T18:00:00.000Z',
        updatedAt: '2026-04-01T18:00:00.000Z',
        venue: {
          id: 'sb-venue-napa',
          name: 'Napa Valley Expo',
          city: 'Napa',
          stateRegion: 'CA',
          country: 'US',
          lat: 38.298,
          lng: -122.282,
          googlePlaceId: null,
          photoUrl: null,
        },
        showPerformers: [
          {
            role: 'headliner',
            sortOrder: 0,
            characterName: null,
            performer: { id: 'p-lorde', name: 'Lorde', imageUrl: null },
          },
          {
            role: 'support',
            sortOrder: 1,
            characterName: null,
            performer: { id: 'p-teddy', name: 'Teddy Swims', imageUrl: null },
          },
          {
            role: 'support',
            sortOrder: 2,
            characterName: null,
            performer: { id: 'p-tash', name: 'Tash Sultana', imageUrl: null },
          },
        ],
        setlists: null,
      },
      'setlistIntel.predictedFestivalSetlists': { entries: [] },
      'shows.songBadges': { badges: {}, titleToSongId: {} },
      'setlistIntel.trackPreviewsForShow': { previews: {} },
      'media.listForShow': [],
    },
  },
  // Theatre show detail — covers the Setlist-tab visibility fix. Before
  // the fix the tab bar showed Overview · Setlist · Media · Notes for
  // theatre/comedy shows and tapping Setlist landed on the wrong_kind
  // cold copy; after the fix the bar drops Setlist entirely.
  {
    name: '13-show-detail-theatre',
    path: '/show/screenshot-show-theatre',
    ready: /Oh, Mary|THEATRE/i,
    trpcStubs: {
      'shows.detail': {
        id: 'screenshot-show-theatre',
        userId: 'pr-screenshots-user',
        kind: 'theatre',
        state: 'ticketed',
        date: daysFromToday(21),
        seat: 'Orch · D 12',
        pricePaid: '189',
        ticketCount: 1,
        productionName: 'Oh, Mary!',
        tourName: null,
        notes: null,
        rating: null,
        source: 'manual',
        ticketmasterId: null,
        ticketUrl: null,
        createdAt: '2026-04-01T18:00:00.000Z',
        updatedAt: '2026-04-01T18:00:00.000Z',
        venue: {
          id: 'sb-venue-lyceum',
          name: 'Lyceum Theatre',
          city: 'New York',
          stateRegion: 'NY',
          country: 'US',
          lat: 40.759,
          lng: -73.984,
          googlePlaceId: null,
          photoUrl: null,
        },
        showPerformers: [
          {
            role: 'headliner',
            sortOrder: 0,
            characterName: null,
            performer: { id: 'p-maya', name: 'Maya Rudolph', imageUrl: null },
          },
        ],
        setlists: null,
      },
      'setlistIntel.predictedSetlist': {
        style: 'cold',
        reason: 'wrong_kind',
        confidence: 0,
      },
      'shows.songBadges': { badges: {}, titleToSongId: {} },
      'setlistIntel.trackPreviewsForShow': { previews: {} },
      'media.listForShow': [],
    },
  },
  // Artist detail hero — covers the Follow + Open-in-Spotify +
  // Open-in-setlist.fm action row. Stubs `spotify.connectionStatus`
  // to "connected" so the Spotify button renders alongside the
  // setlist.fm button. The performer payload mirrors the full venue
  // row + the isFollowed / showCount stats the screen reads.
  {
    name: '14-artist-detail',
    path: '/artists/screenshot-artist',
    ready: /ARTIST|Phoebe Bridgers/i,
    trpcStubs: {
      'spotify.connectionStatus': {
        connected: true,
        displayName: 'Screenshot Shim',
        product: 'premium',
        spotifyUserId: 'shim',
      },
      'performers.detail': {
        id: 'screenshot-artist',
        name: 'Phoebe Bridgers',
        imageUrl: null,
        musicbrainzId: 'b46752ad-7f01-4f30-9b1d-77a9eb1ed4d8',
        ticketmasterAttractionId: null,
        spotifyArtistId: '1r1uxoy19fzMxunt3ONAkG',
        createdAt: '2024-01-01T00:00:00.000Z',
        updatedAt: '2024-01-01T00:00:00.000Z',
        isFollowed: true,
        showCount: 3,
        firstSeen: '2018-09-12',
        lastSeen: '2024-05-04',
      },
      'performers.userShows': [],
      'media.listForPerformer': [],
    },
  },
];

const variant = (process.env.PR_SCREENSHOT_VARIANT ?? 'after').toLowerCase();

test.beforeAll(() => {
  mkdirSync(OUT_DIR, { recursive: true });
});

test.describe('pr screenshots — mobile', () => {
  for (const route of ROUTES) {
    test(`${route.name} (${variant})`, async ({ page }) => {
      if (!route.skipAuthSeed) {
        await page.addInitScript(
          ({ token, userJson }) => {
            window.localStorage.setItem('secureStore::showbook.auth.token', token);
            window.localStorage.setItem('secureStore::showbook.auth.user', userJson);
            window.localStorage.setItem(
              'secureStore::showbook.auth.firstRunComplete',
              'true',
            );
          },
          { token: TEST_SESSION.token, userJson: JSON.stringify(TEST_SESSION.user) },
        );
      }

      // Stub every tRPC call. Per-route `trpcStubs` win for matching
      // procedures; the rest fall back to empty payloads so screens that
      // render data-driven UI land on their empty-state branch.
      await page.route('**/api/trpc/**', async (route_) => {
        const url = new URL(route_.request().url());
        const procedurePath = url.pathname.split('/api/trpc/')[1] ?? '';
        const baseProcedure = procedurePath.split('?')[0] ?? '';
        const isBatch = url.searchParams.get('batch') === '1';
        const procedures = isBatch ? baseProcedure.split(',') : [baseProcedure];

        const dataFor = (proc: string): unknown => {
          if (route.trpcStubs && proc in route.trpcStubs) {
            return route.trpcStubs[proc];
          }
          if (proc === 'discover.watchedAnnouncementIds' || proc === 'discover.savedShows') {
            // string[] on the real router; the map screen builds
            // `new Set()` from it, and the feed-shaped fallback below
            // crashes the /map route into the error boundary.
            return [];
          }
          if (proc.startsWith('discover.')) {
            return { items: [], hasRegions: false, nextCursor: null };
          }
          if (
            proc === 'shows.list' ||
            proc === 'performers.list' ||
            proc === 'performers.followed' ||
            proc === 'venues.list' ||
            proc === 'venues.followed'
          ) {
            return [];
          }
          return null;
        };

        const results = procedures.map((p) => ({
          result: { data: { json: dataFor(p) } },
        }));

        await route_.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(isBatch ? results : results[0]),
        });
      });

      await page.goto(route.path);

      try {
        await expect(page.getByText(route.ready).first()).toBeVisible({
          timeout: 8_000,
        });
      } catch {
        // BEFORE captures against the parent commit won't always show the
        // new copy — fall back to a soft wait so the capture still
        // succeeds against the pre-change tree.
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(500);
      }

      // Settle for any Reanimated frames before snapshotting.
      await page.waitForTimeout(600);

      if (route.scrollToBottom) {
        // RN Web ScrollView renders as an overflow:scroll div. Find any
        // descendant whose content overflows and scroll it to the
        // bottom — covers both the window and the inner ScrollView.
        await page.evaluate(() => {
          window.scrollTo(0, document.body.scrollHeight);
          const scrollables = Array.from(
            document.querySelectorAll('*'),
          ).filter((el) => {
            const style = getComputedStyle(el);
            return (
              (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
              el.scrollHeight > el.clientHeight
            );
          });
          for (const el of scrollables) {
            (el as HTMLElement).scrollTop = el.scrollHeight;
          }
        });
        await page.waitForTimeout(250);
      }

      await page.screenshot({
        path: join(OUT_DIR, `${route.name}-${variant}.png`),
        fullPage: true,
        animations: 'disabled',
      });
    });
  }
});
