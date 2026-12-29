import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

type Status = {
  config: { url: string; frequencyDays: number; savedAt?: string } | null;
  lastRun: {
    id?: string;
    status: string;
    completedAt: Date | null;
    startedAt: Date;
    eventsCreated: number;
    eventsFound: number;
    errorMessage: string | null;
  } | null;
};

const state: {
  isAdmin: boolean | undefined;
  data: Status | undefined;
  pending: boolean;
  error: { message: string } | null;
  resets: number;
  saved: unknown[];
  invalidated: unknown[];
  refreshed: number;
  poll: unknown;
} = {
  isAdmin: true,
  data: undefined,
  pending: false,
  error: null,
  resets: 0,
  saved: [],
  invalidated: [],
  refreshed: 0,
  poll: false,
};

let saveOpts: { onSuccess?: (data: { checkQueued: boolean }, input: { config: unknown }) => void } = {};

mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({
        venues: {
          scrapeStatus: { invalidate: (v: unknown) => state.invalidated.push(v) },
          upcomingAnnouncements: { invalidate: () => state.refreshed++ },
          detail: { invalidate: () => state.refreshed++ },
        },
      }),
      admin: {
        amIAdmin: {
          useQuery: () => ({
            data: state.isAdmin === undefined ? undefined : { isAdmin: state.isAdmin },
          }),
        },
      },
      venues: {
        scrapeStatus: {
          useQuery: (_input: unknown, opts: { refetchInterval: unknown }) => {
            state.poll = opts.refetchInterval;
            return { data: state.data };
          },
        },
        saveScrapeConfig: {
          useMutation: (opts: typeof saveOpts) => {
            saveOpts = opts;
            return {
              isPending: state.pending,
              error: state.error,
              mutate: (v: unknown) => state.saved.push(v),
              reset: () => {
                state.resets++;
              },
            };
          },
        },
      },
    },
  },
});

let Mod: typeof import('../ScrapeConfigSection');
before(async () => {
  Mod = await import('../ScrapeConfigSection');
});

beforeEach(() => {
  cleanup();
  state.isAdmin = true;
  state.data = { config: null, lastRun: null };
  state.pending = false;
  state.error = null;
  state.resets = 0;
  state.saved = [];
  state.invalidated = [];
  state.refreshed = 0;
});

const section = () => <Mod.ScrapeConfigSection venueId="v1" venueName="Brooklyn Steel" />;

describe('ScrapeConfigSection', () => {
  it('asks for a calendar page when none is set, and saves it with the frequency', () => {
    const { getByRole, queryByRole, getByTestId } = render(section());
    assert.ok(getByTestId('scrape-config'));
    assert.ok(getByRole('heading', { name: 'Scrape config' }));
    const save = getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    assert.equal(save.disabled, true);
    assert.equal(getByRole('button', { name: 'Week' }).getAttribute('aria-pressed'), 'true');
    // Nothing to go back to yet, so no Cancel.
    assert.equal(queryByRole('button', { name: 'Cancel' }), null);
  });

  it('saves a trimmed URL and the chosen frequency', () => {
    const { getByRole, getByLabelText } = render(section());
    fireEvent.change(getByLabelText(/Calendar page/), {
      target: { value: ' https://bk.example/cal ' },
    });
    fireEvent.click(getByRole('button', { name: 'Month' }));
    assert.equal(getByRole('button', { name: 'Month' }).getAttribute('aria-pressed'), 'true');
    fireEvent.click(getByRole('button', { name: 'Save' }));
    assert.deepEqual(state.saved, [
      { venueId: 'v1', config: { url: 'https://bk.example/cal', frequencyDays: 30 } },
    ]);
    act(() => saveOpts.onSuccess?.({ checkQueued: true }, { config: {} }));
    assert.deepEqual(state.invalidated, [{ venueId: 'v1' }]);
  });

  it('polls after a save until the new run finishes, then refreshes the page', () => {
    const run = (id: string, status: string) => ({
      id,
      status,
      completedAt: new Date(),
      startedAt: new Date(),
      eventsCreated: 5,
      eventsFound: 5,
      errorMessage: null,
    });
    const config = { url: 'https://bk.example/cal', frequencyDays: 7 };
    state.data = { config, lastRun: run('r1', 'success') };
    const { getByText, rerender } = render(section());
    assert.equal(state.poll, false);
    act(() => saveOpts.onSuccess?.({ checkQueued: true }, { config }));
    // The run before the save doesn't count as the answer.
    assert.equal(state.poll, 3_000);
    assert.ok(getByText('Checking the page now…'));
    state.data = { config, lastRun: run('r2', 'running') };
    rerender(section());
    assert.equal(state.poll, 3_000);
    state.data = { config, lastRun: run('r2', 'success') };
    rerender(section());
    assert.equal(state.poll, false);
    assert.equal(state.refreshed, 2);
    assert.ok(getByText(/5 new events, 5 found/));
  });

  it('waits for the check of the address saved last', () => {
    const run = (id: string, startedAt: Date) => ({
      id,
      status: 'success',
      completedAt: startedAt,
      startedAt,
      eventsCreated: 3,
      eventsFound: 3,
      errorMessage: null,
    });
    const now = Date.now();
    const config = { url: 'https://b.example', frequencyDays: 7, savedAt: new Date(now).toISOString() };
    state.data = { config, lastRun: null };
    const { getByText, rerender } = render(section());
    act(() => saveOpts.onSuccess?.({ checkQueued: true }, { config }));
    state.data = { config, lastRun: run('first-address', new Date(now - 2_000)) };
    rerender(section());
    assert.ok(getByText('Checking the page now…'));
    state.data = { config, lastRun: run('second-address', new Date(now + 1_000)) };
    rerender(section());
    assert.ok(getByText(/3 new events, 3 found/));
  });

  it('says so when the check could not start', () => {
    state.data = { config: { url: 'https://b.example', frequencyDays: 7 }, lastRun: null };
    const { getByText } = render(section());
    act(() => saveOpts.onSuccess?.({ checkQueued: false }, { config: {} }));
    assert.ok(getByText(/the check couldn't start/));
    assert.equal(state.poll, false);
  });

  it('shows the saved config with the last run, and edits it', () => {
    state.data = {
      config: { url: 'https://bk.example/cal', frequencyDays: 1 },
      lastRun: {
        status: 'success',
        completedAt: new Date(Date.now() - 2 * 3600_000),
        startedAt: new Date(),
        eventsCreated: 2,
        eventsFound: 9,
        errorMessage: null,
      },
    };
    const { getByRole, getByText, queryByRole } = render(section());
    assert.ok(getByRole('link', { name: 'https://bk.example/cal' }));
    assert.ok(getByText('every 1 day'));
    assert.ok(getByText(/2 hours ago: 2 new events, 9 found/));
    fireEvent.click(getByRole('button', { name: 'Edit' }));
    assert.equal(getByRole('button', { name: 'Day' }).getAttribute('aria-pressed'), 'true');
    assert.ok(getByText(/2 new events/));
    fireEvent.change(getByRole('textbox'), { target: { value: 'https://draft.example' } });
    fireEvent.click(getByRole('button', { name: 'Cancel' }));
    assert.equal(queryByRole('button', { name: 'Save' }), null);
    assert.equal(state.resets, 1);
    // Editing again starts from the saved URL, not the abandoned draft.
    fireEvent.click(getByRole('button', { name: 'Edit' }));
    assert.equal((getByRole('textbox') as HTMLInputElement).value, 'https://bk.example/cal');
  });

  it('confirms before removing the config', () => {
    state.data = {
      config: { url: 'https://bk.example/cal', frequencyDays: 14 },
      lastRun: {
        status: 'error',
        completedAt: null,
        startedAt: new Date(Date.now() - 3 * 86_400_000),
        eventsCreated: 0,
        eventsFound: 0,
        errorMessage: null,
      },
    };
    const { getByRole, getByText, queryByRole } = render(section());
    assert.ok(getByText('every 14 days'));
    assert.ok(getByText(/3 days ago: couldn't read the page. Unknown error/));
    fireEvent.click(getByRole('button', { name: 'Remove' }));
    const dialog = getByRole('dialog', { name: 'Stop scraping Brooklyn Steel?' });
    assert.ok(dialog);
    fireEvent.click(getByRole('button', { name: 'Cancel' }));
    assert.equal(queryByRole('dialog'), null);
    fireEvent.click(getByRole('button', { name: 'Remove' }));
    fireEvent.click(getByRole('button', { name: 'Stop scraping' }));
    assert.deepEqual(state.saved, [{ venueId: 'v1', config: null }]);
  });

  it('describes a run still in progress and surfaces save errors', () => {
    state.pending = true;
    state.error = { message: 'Invalid URL' };
    state.data = {
      config: { url: 'https://bk.example/cal', frequencyDays: 7 },
      lastRun: {
        status: 'running',
        completedAt: null,
        startedAt: new Date(),
        eventsCreated: 0,
        eventsFound: 0,
        errorMessage: null,
      },
    };
    const { getByText, getByRole } = render(section());
    assert.ok(getByText(/just now: still running/));
    fireEvent.click(getByRole('button', { name: 'Edit' }));
    assert.ok(getByText('Invalid URL'));
    assert.ok(getByRole('button', { name: 'Saving…' }));
  });

  it('says so when the page was read but held no shows', () => {
    const now = new Date();
    state.data = {
      config: { url: 'https://x.example', frequencyDays: 7 },
      lastRun: {
        status: 'success',
        completedAt: now,
        startedAt: now,
        eventsCreated: 0,
        eventsFound: 0,
        errorMessage: null,
      },
    };
    assert.ok(render(section()).getByText(/no upcoming shows found on this page/));
  });

  it('says no scrape has run when there is a config but no run', () => {
    state.data = { config: { url: 'https://x.example', frequencyDays: 7 }, lastRun: null };
    const { getByText } = render(section());
    assert.ok(getByText(/No scrape has run yet/));
  });
});

// Setting the calendar page is admin only on the server
// (venues.saveScrapeConfig), so nobody else is offered the controls.
describe('ScrapeConfigSection for a non-admin', () => {
  const savedConfig: Status = {
    config: { url: 'https://bk.example/cal', frequencyDays: 7 },
    lastRun: {
      status: 'success',
      completedAt: new Date(Date.now() - 2 * 3600_000),
      startedAt: new Date(),
      eventsCreated: 2,
      eventsFound: 9,
      errorMessage: null,
    },
  };

  it('renders nothing when no calendar page is set', () => {
    state.isAdmin = false;
    const { container, queryByTestId, queryByRole } = render(section());
    assert.equal(queryByTestId('scrape-config'), null);
    assert.equal(queryByRole('textbox'), null);
    assert.equal(queryByRole('button', { name: 'Save' }), null);
    assert.equal(container.innerHTML, '');
  });

  it('shows the saved config and last run read-only, with no Edit or Remove', () => {
    state.isAdmin = false;
    state.data = savedConfig;
    const { getByRole, getByText, queryByRole } = render(section());
    assert.ok(getByRole('link', { name: 'https://bk.example/cal' }));
    assert.ok(getByText('every 7 days'));
    assert.ok(getByText(/2 hours ago: 2 new events, 9 found/));
    assert.equal(queryByRole('button', { name: 'Edit' }), null);
    assert.equal(queryByRole('button', { name: 'Remove' }), null);
    assert.equal(queryByRole('button', { name: 'Save' }), null);
    assert.equal(queryByRole('textbox'), null);
    assert.deepEqual(state.saved, []);
  });

  it('treats an unanswered admin check as not an admin', () => {
    state.isAdmin = undefined;
    assert.equal(render(section()).queryByTestId('scrape-config'), null);
    cleanup();
    state.data = savedConfig;
    const { getByTestId, queryByRole } = render(section());
    assert.ok(getByTestId('scrape-config'));
    assert.equal(queryByRole('button', { name: 'Edit' }), null);
  });
});
