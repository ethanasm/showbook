/**
 * Regression tests for QA fixes:
 * - Non-music shows (comedy, theatre) omit Apple Music / Spotify Fan loyalty and
 *   music playlist stubs, while past concerts keep them.
 * - Demo show actions (Mark cancelled, Delete) invoke `.mutate` rather than
 *   unhandled `void mutateAsync`, avoiding uncaught pageerrors.
 * - LivePreview omits negative prices and out-of-range dates, and preserves full
 *   artist text in `title` while clamping visually.
 * - DemoProvider / useIsDemo propagates demo state.
 */

import { afterEach, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { LivePreview } from '../../app/(app)/add/LivePreview';
import { MediaTab } from '../show-tabs/MediaTab';
import { DemoProvider, useIsDemo } from '../../lib/demo-context';

const mutateTicketStatusCalls: unknown[] = [];
const mutateDeleteCalls: unknown[] = [];
let mutateAsyncCalled = false;

const queryStub = () => ({ data: undefined, isLoading: false, isError: false });

mock.module('next/navigation', {
  namedExports: {
    useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
    useSearchParams: () => new URLSearchParams(),
    usePathname: () => '/shows/show-1',
  },
});

mock.module('../../lib/useAccountAccess', {
  namedExports: {
    useAccountAccess: () => ({
      loaded: true,
      spotify: false,
      appleMusic: true,
    }),
  },
});

mock.module('../ShowPassCard', { namedExports: { ShowPassCard: () => null } });
mock.module('../../lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({
        shows: { detail: { setData: () => {}, invalidate: () => {} }, invalidate: () => {} },
        performers: { invalidate: () => {} },
        venues: { invalidate: () => {} },
        media: { listForShow: { invalidate: () => {} }, getQuota: { invalidate: () => {} } },
        spotify: { playbackToken: { fetch: async () => null } },
      }),
      media: {
        listForShow: { useQuery: queryStub },
        listForVenue: { useQuery: queryStub },
        listForPerformer: { useQuery: queryStub },
        getQuota: { useQuery: queryStub },
        createUploadIntent: { useMutation: () => ({ mutateAsync: async () => ({}), isPending: false }) },
        completeUpload: { useMutation: () => ({ mutateAsync: async () => ({}), isPending: false }) },
        delete: { useMutation: () => ({ mutate: () => {} }) },
        setPerformers: { useMutation: () => ({ mutateAsync: async () => ({}), isPending: false }) },
      },
      sales: { forShow: { useQuery: queryStub }, undated: { useQuery: queryStub } },
      setlistIntel: {
        predictedSetlist: { useQuery: queryStub },
        predictedFestivalSetlists: { useQuery: queryStub },
        trackPreviewsForShow: { useQuery: queryStub },
        primingStat: { useQuery: queryStub },
        fanLoyalty: { useQuery: queryStub },
      },
      schedule: { forShow: { useQuery: queryStub }, setDeliveryReminder: { useMutation: () => ({ mutate: () => {} }) } },
      preferences: {
        get: { useQuery: queryStub },
      },
      shows: {
        songBadges: { useQuery: queryStub },
        setNotes: { useMutation: () => ({ mutateAsync: async () => ({}) }) },
        setTicketStatus: {
          useMutation: () => ({
            mutate: (vars: unknown) => {
              mutateTicketStatusCalls.push(vars);
            },
            mutateAsync: async () => {
              mutateAsyncCalled = true;
              throw new Error('should not use unhandled mutateAsync');
            },
          }),
        },
        delete: {
          useMutation: () => ({
            isPending: false,
            mutate: (vars: unknown) => {
              mutateDeleteCalls.push(vars);
            },
            mutateAsync: async () => {
              mutateAsyncCalled = true;
              throw new Error('should not use unhandled mutateAsync');
            },
          }),
        },
        updateState: { useMutation: () => ({ mutate: () => {} }) },
      },
      spotify: {
        connectionStatus: { useQuery: () => ({ data: { connected: false }, isLoading: false }) },
      },
      appleMusic: {
        connectionStatus: { useQuery: () => ({ data: { connected: false }, isLoading: false }) },
        setlistInLibrary: { useQuery: queryStub },
      },
    },
  },
});

mock.module('../../lib/sidebar-counts', {
  namedExports: {
    useInvalidateSidebarCounts: () => () => {},
  },
});

let ShowDetailTabsView: typeof import('../show-tabs/ShowDetailTabsView').ShowDetailTabsView;

before(async () => {
  ({ ShowDetailTabsView } = await import('../show-tabs/ShowDetailTabsView'));
});

afterEach(() => {
  cleanup();
  mutateTicketStatusCalls.length = 0;
  mutateDeleteCalls.length = 0;
  mutateAsyncCalled = false;
});

function makeShow(kind: 'concert' | 'comedy' | 'theatre' | 'festival', state: 'past' | 'ticketed' = 'past') {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    kind,
    state,
    ticketStatus: null,
    date: state === 'past' ? '2024-06-15' : '2099-06-15',
    endDate: null,
    clock: null,
    plan: null,
    listing: null,
    venueInfo: { address: null, curfew: null, rules: null }, news: [],
    ticketUrl: null,
    seat: null,
    pricePaid: null,
    ticketCount: 1,
    tourName: null,
    productionName: kind === 'theatre' ? 'Hamilton' : null,
    setlist: null,
    setlists: null,
    coverImageUrl: null,
    notes: null,
    venue: { id: 'v1', name: 'Greek Theatre', city: 'Los Angeles', stateRegion: 'California' },
    showPerformers: [
      {
        role: 'headliner' as const,
        sortOrder: 0,
        characterName: null,
        performer: { id: 'p1', name: kind === 'comedy' ? 'Ali Wong' : 'Phoebe Bridgers', imageUrl: null },
      },
    ],
  };
}

describe('ShowDetailTabsView non-music gating and demo error handling', () => {
  it('omits Fan loyalty Apple Music prompt for past comedy and theatre shows', () => {
    const comedy = render(<ShowDetailTabsView show={makeShow('comedy', 'past')} />);
    assert.equal(comedy.queryByTestId('fan-loyalty-ring-disconnected'), null);
    assert.equal(comedy.queryByText(/Connect Apple Music/i), null);
    comedy.unmount();

    const theatre = render(<ShowDetailTabsView show={makeShow('theatre', 'past')} />);
    assert.equal(theatre.queryByTestId('fan-loyalty-ring-disconnected'), null);
    assert.equal(theatre.queryByText(/Connect Apple Music/i), null);
    theatre.unmount();
  });

  it('keeps Fan loyalty prompt for past concert shows when music service is enabled', () => {
    const concert = render(<ShowDetailTabsView show={makeShow('concert', 'past')} />);
    assert.ok(concert.getByTestId('fan-loyalty-ring-disconnected'));
    assert.ok(concert.getByText(/Connect Apple Music/i));
  });

  it('uses .mutate (not unhandled mutateAsync) for Mark cancelled and Delete', () => {
    const view = render(<ShowDetailTabsView show={makeShow('concert', 'ticketed')} />);
    fireEvent.click(view.getByTestId('show-actions-more'));
    fireEvent.click(view.getByTestId('action-mark-cancelled'));
    assert.equal(mutateTicketStatusCalls.length, 1);
    assert.deepEqual(mutateTicketStatusCalls[0], {
      showId: '00000000-0000-4000-8000-000000000001',
      status: 'cancelled',
    });

    fireEvent.click(view.getByTestId('show-actions-more'));
    fireEvent.click(view.getByTestId('action-delete-show'));
    fireEvent.click(view.getByTestId('delete-show-confirm'));
    assert.equal(mutateDeleteCalls.length, 1);
    assert.deepEqual(mutateDeleteCalls[0], {
      showId: '00000000-0000-4000-8000-000000000001',
    });
    assert.equal(mutateAsyncCalled, false);
  });
});

describe('MediaTab interactive cards and non-music gating', () => {
  it('omits playlist card and dead Ticket stub placeholder when isMusicKind is false', () => {
    const view = render(
      <MediaTab
        showId="show-1"
        isPast
        isMusicKind={false}
        musicEnabled
        venue={{ id: 'v1', name: 'Greek Theatre', hasCoords: true }}
        mediaSection={<div>gallery</div>}
      />,
    );
    assert.equal(view.queryByText(/I-heard playlist/i), null);
    assert.equal(view.queryByText(/Ticket stub/i), null);
    const venueLink = view.getByTestId('media-link-venue') as HTMLAnchorElement;
    assert.equal(venueLink.getAttribute('href'), '/map?venue=v1');
    assert.match(venueLink.textContent ?? '', /Venue map/);
  });

  it('links I-heard playlist to Setlist tab with synced song count and falls back to venue detail without coords', () => {
    const view = render(
      <MediaTab
        showId="show-46"
        isPast
        isMusicKind
        musicEnabled
        syncedSongCount={46}
        venue={{ id: 'v2', name: "Levi's Stadium", hasCoords: false }}
        mediaSection={<div>gallery</div>}
      />,
    );
    const playlistLink = view.getByTestId('media-link-playlist') as HTMLAnchorElement;
    assert.equal(playlistLink.getAttribute('href'), '/shows/show-46?tab=setlist');
    assert.match(playlistLink.textContent ?? '', /46 songs synced/);
    assert.equal(view.queryByText(/After the setlist syncs/i), null);

    const venueLink = view.getByTestId('media-link-venue') as HTMLAnchorElement;
    assert.equal(venueLink.getAttribute('href'), '/venues/v2');
    assert.match(venueLink.textContent ?? '', /Venue details/);
  });

  it('shows Live playlist link for upcoming music shows when hypePlaylistEnabled is true', () => {
    const view = render(
      <MediaTab
        showId="show-up"
        isPast={false}
        isMusicKind
        musicEnabled
        hypePlaylistEnabled
        venue={{ id: 'v1', name: 'Greek Theatre', hasCoords: true }}
        mediaSection={<div>gallery</div>}
      />,
    );
    const playlistLink = view.getByTestId('media-link-playlist') as HTMLAnchorElement;
    assert.equal(playlistLink.getAttribute('href'), '/shows/show-up?tab=setlist');
    assert.match(playlistLink.textContent ?? '', /Live playlist/);
  });
});

describe('LivePreview validation hygiene and long artist title', () => {
  it('omits negative price and out-of-range dates, and exposes full long artist title attribute', () => {
    const longArtist = 'A'.repeat(200);
    const view = render(
      <LivePreview
        kind="concert"
        date="1800-01-01"
        venue={{ name: 'The Fillmore', city: 'San Francisco' }}
        headliner={{ name: longArtist }}
        productionName=""
        performers={[]}
        seat=""
        pricePaid="-50"
        ticketCount="-3"
        tourName=""
        setlistsByPerformer={{}}
        stagedMedia={[]}
        isEditMode={false}
      />,
    );
    assert.equal(view.queryByText(/1800/), null);
    assert.equal(view.queryByText(/\$-50/), null);
    assert.equal(view.queryByText(/-3/), null);
    const titleEl = view.container.querySelector('.add-ticket__title');
    assert.equal(titleEl?.getAttribute('title'), longArtist);
  });
});

describe('DemoProvider / useIsDemo', () => {
  function Probe() {
    return <span data-testid="demo-flag">{useIsDemo() ? 'demo' : 'real'}</span>;
  }

  it('defaults to false and propagates true when wrapped', () => {
    const outside = render(<Probe />);
    assert.equal(outside.getByTestId('demo-flag').textContent, 'real');
    outside.unmount();

    const inside = render(
      <DemoProvider isDemo>
        <Probe />
      </DemoProvider>,
    );
    assert.equal(inside.getByTestId('demo-flag').textContent, 'demo');
  });
});
