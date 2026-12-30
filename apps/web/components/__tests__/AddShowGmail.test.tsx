/**
 * Component tests for the Add page's "Gmail receipts" import: the
 * results list (scanning, empty, and clickable matches) and the hook
 * that opens the OAuth popup and scans on the token message.
 */

import { describe, it, beforeEach, before, mock } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import type { GmailResult } from '@/app/(app)/add/types';

mock.module('@/lib/trpc', { namedExports: { trpc: {} } });

let Mod: typeof import('../add/AddShowGmail');
before(async () => {
  Mod = await import('../add/AddShowGmail');
});
beforeEach(() => cleanup());

const RESULT = {
  headliner: 'Radiohead',
  venue_name: 'Madison Square Garden',
  date: '2025-06-01',
  seat: 'ORCH L 14',
  price: '120',
} as unknown as GmailResult;

function api(over: Partial<import('../add/AddShowGmail').GmailImportApi> = {}) {
  return { scanning: false, results: [], showResults: true, start: () => {}, hide: () => {}, ...over };
}

describe('AddShowGmail', () => {
  it('renders nothing when results are hidden', () => {
    const { container } = render(
      <Mod.AddShowGmail gmail={api({ showResults: false })} showName="Radiohead" onSelect={() => {}} />,
    );
    assert.equal(container.innerHTML, '');
  });

  it('shows the scanning status', () => {
    const { getByRole } = render(
      <Mod.AddShowGmail gmail={api({ scanning: true })} showName="Radiohead" onSelect={() => {}} />,
    );
    assert.match(getByRole('status').textContent ?? '', /Scanning Gmail for .Radiohead./);
  });

  it('shows the daily-limit notice instead of the empty-scan message', () => {
    const { getByTestId, queryByText } = render(
      <Mod.AddShowGmail
        gmail={api({ dailyLimit: { limit: 'ai', resetsAt: '2026-12-13T00:00:00.000Z' } })}
        showName="Radiohead"
        onSelect={() => {}}
      />,
    );
    assert.match(getByTestId('daily-limit-notice').textContent ?? '', /AI-assisted features are paused until/);
    assert.equal(queryByText(/No ticket emails matched/), null);
  });

  it('shows a problem instead of the empty-scan message', () => {
    const { getByRole, queryByText } = render(
      <Mod.AddShowGmail gmail={api({ problem: 'needs-name' })} showName="" onSelect={() => {}} />,
    );
    assert.match(getByRole('alert').textContent ?? '', /Add the artist or title first/);
    assert.equal(queryByText(/No ticket emails matched/), null);
  });

  it('explains an empty scan', () => {
    const { getByText } = render(<Mod.AddShowGmail gmail={api()} showName="Radiohead" onSelect={() => {}} />);
    assert.ok(getByText(/No ticket emails matched/));
  });

  it('selects a match and hides the list', () => {
    let selected: GmailResult | null = null;
    let hidden = 0;
    const { getByRole } = render(
      <Mod.AddShowGmail
        gmail={api({ results: [RESULT], hide: () => { hidden += 1; } })}
        showName="Radiohead"
        onSelect={(r) => { selected = r; }}
      />,
    );
    const btn = getByRole('button', { name: /Radiohead/ });
    assert.match(btn.textContent ?? '', /Madison Square Garden2025-06-01ORCH L 14\$120/);
    fireEvent.click(btn);
    assert.equal(selected, RESULT);
    assert.equal(hidden, 1);
  });
});

describe('useAddShowGmail', () => {
  function setup(headliner: string, mutateAsync: (input: unknown) => Promise<GmailResult[]>, otherEntries = false, agreed = true) {
    const popup = { closed: false };
    const opened: string[] = [];
    window.open = ((url: string) => {
      opened.push(url);
      return popup;
    }) as unknown as typeof window.open;
    const inputs: unknown[] = [];
    const inbox = { opened: 0 };
    const hook = renderHook(() =>
      Mod.useAddShowGmail({
        askConsent: async () => agreed,
        scanGmailForShow: {
          mutateAsync: async (input: unknown) => {
            inputs.push(input);
            return mutateAsync(input);
          },
        } as never,
        getShowName: () => headliner,
        getVenueName: () => 'MSG',
        hasOtherEntries: () => otherEntries,
        openInboxImport: () => { inbox.opened += 1; },
      }),
    );
    return { hook, opened, inputs, popup, inbox };
  }

  for (const typed of ['', '  ']) {
    it(`opens the whole-inbox import when the headliner is "${typed}"`, () => {
      const { hook, opened, inbox } = setup(typed, async () => []);
      act(() => hook.result.current.start());
      assert.equal(inbox.opened, 1);
      assert.equal(opened.length, 0);
      assert.equal(hook.result.current.showResults, false);
    });
  }

  it('asks for a name rather than leave a form with something in it', () => {
    const { hook, opened, inbox } = setup('', async () => [], true);
    act(() => hook.result.current.start());
    assert.equal(inbox.opened, 0);
    assert.equal(opened.length, 0);
    assert.equal(hook.result.current.problem, 'needs-name');
    assert.equal(hook.result.current.showResults, true);
  });

  it('says so when the browser blocks the popup', () => {
    const { hook } = setup('Radiohead', async () => []);
    window.open = () => null;
    act(() => hook.result.current.start());
    assert.equal(hook.result.current.problem, 'blocked');
    assert.equal(hook.result.current.scanning, false);
  });

  it('ignores a second press while scanning, and messages from elsewhere', () => {
    const { hook, opened, inputs, popup } = setup('Radiohead', async () => []);
    act(() => hook.result.current.start());
    act(() => hook.result.current.start());
    assert.equal(opened.length, 1);
    act(() => {
      window.dispatchEvent(new window.MessageEvent('message', { origin: 'https://evil.example', data: { type: 'gmail-auth', accessToken: 'x' } }));
    });
    assert.deepEqual(inputs, []);
    popup.closed = true;
  });

  it('keeps scanning after the popup closes itself', async () => {
    let finish: (r: GmailResult[]) => void = () => {};
    const { hook, popup, inbox } = setup('Radiohead', () => new Promise((resolve) => { finish = resolve; }));
    act(() => hook.result.current.start());
    act(() => {
      window.dispatchEvent(new window.MessageEvent('message', { origin: window.location.origin, data: { type: 'gmail-auth', accessToken: 'tok' } }));
    });
    popup.closed = true;
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
    assert.equal(hook.result.current.scanning, true);
    await act(async () => finish([RESULT]));
    assert.equal(hook.result.current.scanning, false);
    assert.deepEqual(hook.result.current.results, [RESULT]);
    assert.equal(inbox.opened, 0);
  });

  it('scans after the auth popup posts a token, then hides', async () => {
    const { hook, opened, inputs, popup } = setup('Radiohead', async () => [RESULT]);
    act(() => hook.result.current.start());
    assert.deepEqual(opened, ['/api/gmail']);
    assert.equal(hook.result.current.scanning, true);
    act(() => {
      window.dispatchEvent(new window.MessageEvent('message', { origin: window.location.origin, data: { type: 'gmail-auth', accessToken: 'tok' } }));
    });
    await waitFor(() => assert.equal(hook.result.current.scanning, false));
    assert.deepEqual(inputs, [{ accessToken: 'tok', headliner: 'Radiohead', venue: 'MSG' }]);
    assert.deepEqual(hook.result.current.results, [RESULT]);
    act(() => hook.result.current.hide());
    assert.equal(hook.result.current.showResults, false);
    popup.closed = true;
  });

  it('scans nothing when the user says no to the question', async () => {
    const { hook, inputs, popup } = setup('Radiohead', async () => [RESULT], false, false);
    act(() => hook.result.current.start());
    act(() => {
      window.dispatchEvent(new window.MessageEvent('message', { origin: window.location.origin, data: { type: 'gmail-auth', accessToken: 'tok' } }));
    });
    await waitFor(() => assert.equal(hook.result.current.scanning, false));
    assert.deepEqual(inputs, []);
    assert.equal(hook.result.current.showResults, false);
    assert.equal(hook.result.current.problem, null);
    popup.closed = true;
  });

  it('clears results when the scan or auth fails', async () => {
    const failing = setup('Radiohead', async () => {
      throw new Error('nope');
    });
    act(() => failing.hook.result.current.start());
    act(() => {
      window.dispatchEvent(new window.MessageEvent('message', { origin: window.location.origin, data: { type: 'gmail-auth', accessToken: 'tok' } }));
    });
    await waitFor(() => assert.equal(failing.hook.result.current.scanning, false));
    assert.deepEqual(failing.hook.result.current.results, []);
    assert.equal(failing.hook.result.current.problem, 'failed');

    const denied = setup('Radiohead', async () => [RESULT]);
    act(() => denied.hook.result.current.start());
    act(() => {
      window.dispatchEvent(new window.MessageEvent('message', { origin: window.location.origin, data: { type: 'gmail-auth-error' } }));
    });
    assert.equal(denied.hook.result.current.scanning, false);
    assert.equal(denied.hook.result.current.problem, 'failed');
    assert.deepEqual(denied.inputs, []);
    failing.popup.closed = true;
    denied.popup.closed = true;
  });

  it('reports a daily limit from the scan', async () => {
    const limited = setup('Radiohead', async () => {
      throw Object.assign(new Error('Daily limit reached.'), {
        data: { dailyLimit: { limit: 'spend', resetsAt: '2026-12-13T00:00:00.000Z' } },
      });
    });
    act(() => limited.hook.result.current.start());
    act(() => {
      window.dispatchEvent(new window.MessageEvent('message', { origin: window.location.origin, data: { type: 'gmail-auth', accessToken: 'tok' } }));
    });
    await waitFor(() => assert.equal(limited.hook.result.current.scanning, false));
    assert.deepEqual(limited.hook.result.current.dailyLimit, {
      limit: 'spend',
      resetsAt: '2026-12-13T00:00:00.000Z',
    });
    // A new scan clears it.
    act(() => limited.hook.result.current.start());
    assert.equal(limited.hook.result.current.dailyLimit, null);
    limited.popup.closed = true;
  });

  it('stops scanning when the popup is closed', async () => {
    const { hook, popup } = setup('Radiohead', async () => []);
    act(() => hook.result.current.start());
    popup.closed = true;
    await waitFor(() => assert.equal(hook.result.current.scanning, false), { timeout: 2000 });
    assert.equal(hook.result.current.showResults, false);
  });
});
