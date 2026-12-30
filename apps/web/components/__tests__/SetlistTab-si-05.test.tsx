/**
 * Component test (P10 follow-up fix #2): SI-05 hide rule —
 * SetlistTab pre-show must not render the HypePlaylistCard when
 * `prediction.style` is 'rotating' or 'improvised', even if the
 * Spotify feature flag is on. Stable and theatrical both still
 * surface the card.
 *
 * The card's children (HypePlaylistCard, SpoilerCurtain) are stubbed
 * via `mock.module` so we don't have to stand up trpc or localStorage
 * to assert which sub-tree mounts.
 */

import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type {
  HotPrediction,
  ImprovisedPrediction,
  RotatingPrediction,
  TheatricalPrediction,
} from '@showbook/api';

// TrackPreview calls trpc on render; stub the trpc client root.
mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      setlistIntel: {
        resolveTrackPreview: {
          useMutation: () => ({
            mutateAsync: async () => ({ previewUrl: null, storeUrl: null, spotifyTrackId: null }),
            isPending: false,
            reset: () => undefined,
          }),
        },
      },
    },
  },
});

// HypePlaylistCard talks to trpc — stub it out to a sentinel marker.
mock.module('../show-tabs/HypePlaylistCard', {
  namedExports: {
    HypePlaylistCard: () => (
      <div data-testid="hype-card-stub">hype</div>
    ),
  },
});

// DiscoveredRail is only rendered for past + musicLayerV2Enabled, but
// it makes a trpc call. Stub it too.
mock.module('../show-tabs/DiscoveredRail', {
  namedExports: {
    DiscoveredRail: () => <div data-testid="discovered-rail-stub" />,
  },
});

let SetlistTabMod: typeof import('../show-tabs/SetlistTab');
let PreviewPlayerMod: typeof import('../../lib/preview-player');
before(async () => {
  SetlistTabMod = await import('../show-tabs/SetlistTab');
  PreviewPlayerMod = await import('../../lib/preview-player');
});

beforeEach(() => cleanup());

const ARTIST = 'Tate McRae';

function stablePrediction(): HotPrediction {
  return {
    style: 'stable',
    confidence: 0.92,
    confidenceNote: null,
    sampleSize: 12,
    tourId: null,
    tourName: 'Test Tour',
    tourCoverage: 'active_tour',
    spoilerBlurDefault: false,
    core: [
      { title: 'Greedy', evidence: '12/12', role: 'opener', songId: null },
      { title: 'Exes', evidence: '10/12', role: 'core', songId: null },
      { title: 'Run For The Hills', evidence: '11/12', role: 'closer', songId: null },
    ],
    likely: [],
    wildcards: [],
    rotation: [],
    setCountPrediction: null,
    multiNightContext: null,
  } as unknown as HotPrediction;
}

function rotatingPrediction(): RotatingPrediction {
  return {
    style: 'rotating',
    copy: 'rotating-style copy',
    confidence: 0.41,
    sampleSize: 80,
    tourId: null,
    tourName: 'Sphere Residency',
    due: [],
    hot: [],
    bustoutCandidates: [],
    positions: [],
    multiNightContext: null,
    setCountPrediction: null,
  } as RotatingPrediction;
}

function theatricalPrediction(): TheatricalPrediction {
  return {
    style: 'theatrical',
    copy: 'theatrical-style copy',
    confidence: 0.78,
    sampleSize: 30,
    tourId: null,
    tourName: 'Eras Tour',
    deterministicSetlist: [
      { title: 'Lavender Haze', act: 'Act I', actIndex: 0, slotShare: 1, probability: 1 },
    ],
    rotatingSlots: [],
    spoilerBlurDefault: false,
    expectedSongCount: 1,
    setCountPrediction: null,
  } as TheatricalPrediction;
}

function improvisedPrediction(): ImprovisedPrediction {
  return {
    style: 'improvised',
    confidence: 0.18,
    sampleSize: 6,
    tourId: null,
    tourName: null,
    spoilerBlurDefault: false,
    copy: "we don't predict song-by-song",
    showModes: [
      { label: 'Regular set', probability: 1, expectedSongCount: 12, occurrences: 1 },
    ],
    vibeSketch: {
      axes: {
        energy: 0.5,
        danceability: 0.5,
        jamLength: 0.5,
        novelty: 0.5,
        heaviness: 0.5,
        psychedelia: 0.5,
        tempo: 0.5,
      },
      deltas: [],
      knownTendencies: [],
      popularPicks: [],
      headlineDescriptor: 'mid-tempo',
      albumsRepresentedRecently: [],
    },
    setCountPrediction: null,
  } as ImprovisedPrediction;
}

describe('SetlistTab — SI-05 hide rule for HypePlaylistCard (pre-show)', () => {
  it('stable prediction renders the hype-card slot (when the page-level gate allows it)', () => {
    // Stable: render with hypePlaylistEnabled=true to confirm the
    // section frame mounts the card when the page gate allows it.
    const { SetlistTab } = SetlistTabMod;
    const { PreviewPlayerProvider } = PreviewPlayerMod;
    const { getByTestId } = render(
      <PreviewPlayerProvider>
        <SetlistTab
          showId="show-1"
          performerId="performer-1"
          isPast={false}
          artistName={ARTIST}
          prediction={stablePrediction()}
          predictionLoading={false}
          hypePlaylistEnabled
        />
      </PreviewPlayerProvider>,
    );
    assert.ok(getByTestId('hype-card-stub'), 'stable should mount the hype card');
    cleanup();
  });

  it('rotating prediction never renders the hype card (SI-05)', () => {
    const { SetlistTab } = SetlistTabMod;
    // Even if hypePlaylistEnabled is forced true (defense in depth),
    // the rotating branch must not render the card.
    const { queryByTestId } = render(
      <SetlistTab
        showId="show-1"
        performerId="performer-1"
        isPast={false}
        artistName={ARTIST}
        prediction={rotatingPrediction()}
        predictionLoading={false}
        hypePlaylistEnabled
      />,
    );
    assert.equal(
      queryByTestId('hype-card-stub'),
      null,
      'rotating must not render hype card',
    );
    cleanup();
  });

  it('improvised prediction never renders the hype card (SI-05)', () => {
    const { SetlistTab } = SetlistTabMod;
    const { queryByTestId } = render(
      <SetlistTab
        showId="show-1"
        performerId="performer-1"
        isPast={false}
        artistName={ARTIST}
        prediction={improvisedPrediction()}
        predictionLoading={false}
        hypePlaylistEnabled
      />,
    );
    assert.equal(
      queryByTestId('hype-card-stub'),
      null,
      'improvised must not render hype card',
    );
    cleanup();
  });

  it('theatrical prediction keeps the hype card (deterministic + ordering-stable)', () => {
    const { SetlistTab } = SetlistTabMod;
    const { getByTestId } = render(
      <SetlistTab
        showId="show-1"
        performerId="performer-1"
        isPast={false}
        artistName={ARTIST}
        prediction={theatricalPrediction()}
        predictionLoading={false}
        hypePlaylistEnabled
      />,
    );
    assert.ok(getByTestId('hype-card-stub'), 'theatrical should mount the hype card');
    cleanup();
  });

  it('without the Spotify switch the stable tab offers no Spotify export at all', () => {
    const { SetlistTab } = SetlistTabMod;
    const { PreviewPlayerProvider } = PreviewPlayerMod;
    const { queryByTestId, queryByText } = render(
      <PreviewPlayerProvider>
        <SetlistTab
          showId="show-1"
          performerId="performer-1"
          isPast={false}
          artistName={ARTIST}
          prediction={stablePrediction()}
          predictionLoading={false}
          hypePlaylistEnabled={false}
          musicEnabled={false}
        />
      </PreviewPlayerProvider>,
    );
    assert.equal(queryByTestId('hype-card-stub'), null);
    // Not the disabled placeholder card either: it also promises Spotify.
    assert.equal(queryByTestId('hype-playlist-placeholder'), null);
    assert.equal(queryByText(/Spotify/), null);
    cleanup();
  });

  it('while the switch is still loading it keeps two columns and shows nothing Spotify', () => {
    const { SetlistTab } = SetlistTabMod;
    const { PreviewPlayerProvider } = PreviewPlayerMod;
    const { container, queryByTestId, queryByText } = render(
      <PreviewPlayerProvider>
        <SetlistTab
          showId="show-1"
          performerId="performer-1"
          isPast={false}
          artistName={ARTIST}
          prediction={stablePrediction()}
          predictionLoading={false}
          hypePlaylistEnabled={false}
          musicEnabled={false}
          musicPending
        />
      </PreviewPlayerProvider>,
    );
    // The second column is held open (so the page does not collapse and
    // re-expand for an account that has Spotify) but stays empty.
    assert.ok(container.querySelector('.sd-cols'));
    assert.ok(queryByTestId('setlist-music-pending'));
    assert.equal(queryByTestId('hype-card-stub'), null);
    assert.equal(queryByTestId('hype-playlist-placeholder'), null);
    assert.equal(queryByText(/Spotify/), null);
    cleanup();
  });
});

describe('SetlistTab — the Setlist spoilers setting', () => {
  type Preference = 'style_default' | 'always_blur' | 'never_blur';
  const show = (
    prediction: HotPrediction | RotatingPrediction | TheatricalPrediction | ImprovisedPrediction,
    spoilerPreference?: Preference,
  ) => {
    const { SetlistTab } = SetlistTabMod;
    const { PreviewPlayerProvider } = PreviewPlayerMod;
    localStorage.clear();
    return render(
      <PreviewPlayerProvider>
        <SetlistTab
          showId="show-1"
          performerId="performer-1"
          isPast={false}
          artistName={ARTIST}
          prediction={prediction}
          predictionLoading={false}
          spoilerPreference={spoilerPreference}
        />
      </PreviewPlayerProvider>,
    );
  };
  const blurred = () => ({ ...stablePrediction(), spoilerBlurDefault: true }) as HotPrediction;

  it('Auto follows the prediction', () => {
    assert.ok(show(blurred(), 'style_default').queryByTestId('spoiler-curtain'));
    cleanup();
    assert.ok(show(blurred()).queryByTestId('spoiler-curtain'));
    cleanup();
    assert.equal(show(stablePrediction(), 'style_default').queryByTestId('spoiler-curtain'), null);
    cleanup();
  });

  it('Show never hides a set', () => {
    const { queryByTestId, queryByText } = show(blurred(), 'never_blur');
    assert.equal(queryByTestId('spoiler-curtain'), null);
    assert.ok(queryByText('Greedy'));
    cleanup();
  });

  it('Hide hides every kind of set until it is revealed', () => {
    for (const prediction of [
      stablePrediction(),
      rotatingPrediction(),
      theatricalPrediction(),
      improvisedPrediction(),
    ]) {
      const { getByTestId, queryByTestId, queryByText } = show(prediction, 'always_blur');
      assert.ok(queryByTestId('spoiler-curtain'), prediction.style);
      assert.equal(queryByText('Greedy'), null);
      assert.equal(queryByText('Lavender Haze'), null);
      fireEvent.click(getByTestId('spoiler-curtain-reveal'));
      assert.equal(queryByTestId('spoiler-curtain'), null, prediction.style);
      cleanup();
    }
  });
});
