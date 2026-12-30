/**
 * The Discover row's one button: Watch / Watching, or a link to the user's
 * own show once they have tickets, which nothing here may delete.
 */
import { beforeEach, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { cleanup, fireEvent, render } from '@testing-library/react';

const require = createRequire(import.meta.url);
const calls: string[] = [];
const toasts: string[] = [];
let onUnwatched: ((result: { success: boolean }) => void) | undefined;

const noop = { invalidate: () => {} };
mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({
        shows: noop,
        discover: { watchedAnnouncementIds: noop, savedShows: noop },
      }),
      discover: {
        watchlist: {
          useMutation: () => ({ isPending: false, mutate: () => calls.push('watch') }),
        },
        unwatchlist: {
          useMutation: (opts: { onSuccess: typeof onUnwatched }) => {
            onUnwatched = opts.onSuccess;
            return { isPending: false, mutate: () => calls.push('unwatch') };
          },
        },
      },
    },
  },
});
mock.module('@/lib/sidebar-counts', {
  namedExports: { useInvalidateSidebarCounts: () => () => {} },
});
mock.module(pathToFileURL(require.resolve('sonner')).href, {
  namedExports: { toast: { info: (m: string) => toasts.push(m) } },
});

let Mod: typeof import('../../app/(app)/discover/WatchButton');
before(async () => {
  Mod = await import('../../app/(app)/discover/WatchButton');
});
beforeEach(() => {
  cleanup();
  calls.length = 0;
  toasts.length = 0;
});

describe('WatchButton', () => {
  it('opens the show instead of unwatching it once there are tickets', () => {
    for (const [state, label] of [['ticketed', 'Ticketed'], ['past', 'Attended']] as const) {
      const { getByText, queryByText, unmount } = render(
        <Mod.WatchButton
          announcementId="a"
          isWatching
          savedShow={{ showId: 's1', state }}
          onToggle={() => {}}
        />,
      );
      const link = getByText(label).closest('a');
      assert.equal(link?.getAttribute('href'), '/shows/s1');
      assert.equal(queryByText('Watching'), null);
      unmount();
    }
    assert.deepEqual(calls, []);
  });

  it('puts the row back, and says why, when the server kept the show', () => {
    const toggles: boolean[] = [];
    const { getByRole } = render(
      <Mod.WatchButton announcementId="a" isWatching onToggle={(_id, on) => toggles.push(on)} />,
    );
    fireEvent.click(getByRole('button'));
    assert.deepEqual(calls, ['unwatch']);
    onUnwatched!({ success: false });
    assert.deepEqual(toggles, [false, true]);
    assert.match(toasts[0]!, /tickets/);
  });
});
