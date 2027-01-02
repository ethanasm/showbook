/**
 * The Discover row's one button: Watch / Watching, or a link to the user's
 * own show once they have tickets, which nothing here may delete.
 */
import { beforeEach, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

const require = createRequire(import.meta.url);
const calls: string[] = [];
const toasts: string[] = [];
let watchError: { message: string; data: { code: string } } | null = null;
let chosen: { chosenId: string | null; savedDate: string | null };
const BOTH = [
  { id: 'matinee', localDate: '2027-02-20', localTime: '13:00', room: 'Main' },
  { id: 'evening', localDate: '2027-02-20', localTime: '19:00', room: 'Main' },
];
let listed = BOTH;
let onUnwatched: ((result: { success: boolean; restorable: boolean }) => void) | undefined;
let onWatched: (() => void) | undefined;
type Undo = { action?: { label: string; onClick: () => void } };
let undo: Undo['action'];

const noop = { invalidate: () => {} };
mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({
        shows: noop,
        discover: { watchedAnnouncementIds: noop, savedShows: noop, performances: { ...noop, getData: () => ({ ...chosen, performances: listed }) } },
      }),
      discover: {
        watchlist: {
          useMutation: (opts: { onSuccess: typeof onWatched }) => {
            onWatched = opts.onSuccess;
            return {
              isPending: false,
              error: watchError,
              reset: () => {
                watchError = null;
              },
              mutate: (input: { performanceId?: string | null }) =>
                calls.push(input.performanceId === undefined ? 'watch' : `watch ${input.performanceId}`),
            };
          },
        },
        performances: {
          useQuery: () => ({
            data: {
              ...chosen,
              performances: listed,
            },
          }),
        },
        unwatchlist: {
          useMutation: (opts: { onSuccess: typeof onUnwatched }) => {
            onUnwatched = opts.onSuccess;
            return { isPending: false, reset: () => {}, mutate: () => calls.push('unwatch') };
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
  namedExports: {
    toast: Object.assign(
      (m: string, opts?: Undo) => {
        toasts.push(m);
        undo = opts?.action;
      },
      { info: (m: string) => toasts.push(m) },
    ),
  },
});

let Mod: typeof import('../../app/(app)/discover/WatchButton');
before(async () => {
  Mod = await import('../../app/(app)/discover/WatchButton');
});
beforeEach(() => {
  cleanup();
  calls.length = 0;
  toasts.length = 0;
  undo = undefined;
  watchError = null;
  listed = BOTH;
  chosen = { chosenId: 'matinee', savedDate: '2027-02-20' };
});

describe('WatchButton', () => {
  it('opens the show instead of unwatching it once there are tickets', () => {
    for (const [state, label] of [['ticketed', 'Have tickets'], ['past', 'Attended']] as const) {
      const { getByText, queryByText, unmount } = render(
        <Mod.WatchButton
          title="Show"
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
      <Mod.WatchButton title="Show" announcementId="a" isWatching onToggle={(_id, on) => toggles.push(on)} />,
    );
    fireEvent.click(getByRole('button'));
    assert.deepEqual(calls, ['unwatch']);
    onUnwatched!({ success: false, restorable: false });
    assert.deepEqual(toggles, [false, true]);
    assert.match(toasts[0]!, /tickets/);
  });

  it('says what changed, and offers the way back', () => {
    const view = (isWatching: boolean, hasPerformances = false) =>
      render(
        <Mod.WatchButton
          title="Show"
          announcementId="a"
          hasPerformances={hasPerformances}
          isWatching={isWatching}
          onToggle={() => {}}
        />,
      );
    const off = view(false);
    fireEvent.click(off.getByRole('button', { name: 'Watch Show' }));
    act(() => onWatched!());
    assert.deepEqual([toasts, undo?.label], [['Watching Show'], 'Undo']);
    undo!.onClick();
    assert.deepEqual(calls.splice(0), ['watch', 'unwatch']);
    off.unmount();

    // Undo on a run brings its chosen performance back with it.
    const on = view(true, true);
    fireEvent.click(on.getByRole('button', { name: 'Watching Show' }));
    fireEvent.click(on.getByRole('button', { name: 'Stop watching' }));
    act(() => onUnwatched!({ success: true, restorable: true }));
    assert.equal(toasts[1], 'Stopped watching Show');
    undo!.onClick();
    assert.deepEqual(calls.splice(0), ['unwatch', 'watch matinee']);
    on.unmount();

    // A note went with this one, so Undo couldn't put it all back.
    const noted = view(true);
    fireEvent.click(noted.getByRole('button', { name: 'Watching Show' }));
    act(() => onUnwatched!({ success: true, restorable: false }));
    assert.equal(undo, undefined);
    noted.unmount();
    calls.length = 0;

    // A night the venue took down can't be chosen again, so there is no Undo.
    chosen = { chosenId: null, savedDate: '2027-02-27' };
    const gone = view(true, true);
    fireEvent.click(gone.getByRole('button', { name: 'Watching Show' }));
    fireEvent.click(gone.getByRole('button', { name: 'Stop watching' }));
    act(() => onUnwatched!({ success: true, restorable: true }));
    assert.equal(undo, undefined);
  });

  it('asks which performance of a listed run, and sends only a change', () => {
    const toggles: boolean[] = [];
    const { getByRole, getByTestId, queryByRole } = render(
      <Mod.WatchButton
        title="Come From Away"
        announcementId="a"
        hasPerformances
        isWatching
        onToggle={(_id, on) => toggles.push(on)}
      />,
    );
    const open = () => fireEvent.click(getByRole('button', { name: /Watching/ }));
    open();
    assert.deepEqual([calls, toggles], [[], []]);
    assert.equal(getByTestId('performance-2027-02-20-13:00').getAttribute('aria-pressed'), 'true');
    fireEvent.click(getByTestId('performance-2027-02-20-13:00'));
    assert.equal(queryByRole('dialog'), null);
    assert.deepEqual(calls, []);

    open();
    fireEvent.click(getByTestId('performance-2027-02-20-19:00'));
    fireEvent.click(getByTestId('performance-undecided'));
    fireEvent.click(getByRole('button', { name: 'Stop watching' }));
    assert.deepEqual(calls, ['watch evening', 'watch null', 'unwatch']);
  });

  it('marks nothing for a show saved for another day, and starts at the first performance', () => {
    chosen = { chosenId: null, savedDate: '2027-02-27' };
    const view = () =>
      render(<Mod.WatchButton title="Come From Away" announcementId="a" hasPerformances isWatching onToggle={() => {}} />);
    const { getByRole, getByTestId, unmount } = view();
    fireEvent.click(getByRole('button', { name: /Watching/ }));
    assert.equal(document.querySelectorAll('[aria-pressed="true"]').length, 0);
    assert.equal(document.activeElement, getByTestId('performance-2027-02-20-13:00'));
    fireEvent.click(getByTestId('performance-undecided'));
    assert.deepEqual(calls, ['watch null']);
    unmount();

    chosen = { chosenId: null, savedDate: null };
    const again = view();
    fireEvent.click(again.getByRole('button', { name: /Watching/ }));
    assert.equal(again.getByTestId('performance-undecided').getAttribute('aria-pressed'), 'true');
  });

  it('keeps the keyboard in the list when the row it was on goes', () => {
    const view = () => <Mod.WatchButton title="Come From Away" announcementId="a" hasPerformances isWatching={false} onToggle={() => {}} />;
    const { getByRole, getByTestId, rerender } = render(view());
    fireEvent.click(getByRole('button', { name: /Watch/ }));
    const evening = getByTestId('performance-2027-02-20-19:00');
    evening.focus();
    rerender(view());
    assert.equal(document.activeElement, evening, 'a new list leaves it where it was');
    listed = BOTH.slice(0, 1);
    rerender(view());
    assert.equal(document.activeElement, getByTestId('performance-2027-02-20-13:00'));
  });

  it('says when a performance is gone rather than asking to try again', () => {
    for (const [code, text] of [['BAD_REQUEST', /no longer listed/], ['INTERNAL_SERVER_ERROR', /Try again/]] as const) {
      watchError = { message: 'That performance is no longer listed.', data: { code } };
      const { getByRole, unmount } = render(
        <Mod.WatchButton title="Come From Away" announcementId="a" hasPerformances isWatching={false} onToggle={() => {}} />,
      );
      fireEvent.click(getByRole('button', { name: /Watch/ }));
      assert.match(getByRole('alert').textContent!, text);
      unmount();
    }
  });

  it('forgets a failed change once the show is removed', () => {
    watchError = { message: 'Down', data: { code: 'INTERNAL_SERVER_ERROR' } };
    const { getByRole, queryByRole } = render(
      <Mod.WatchButton title="Come From Away" announcementId="a" hasPerformances isWatching onToggle={() => {}} />,
    );
    const open = () => fireEvent.click(getByRole('button', { name: /Watching/ }));
    open();
    assert.ok(getByRole('alert'));
    act(() => onUnwatched!({ success: true, restorable: true }));
    assert.equal(queryByRole('dialog'), null);
    open();
    assert.equal(queryByRole('alert'), null);
  });
});
