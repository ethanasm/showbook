/**
 * Component tests for the Add page chat. A parse is written into the
 * form through `onParsed` (chat never saves on its own), and the reply
 * says what was filled. An upcoming show also triggers a "did you mean
 * one of these?" Ticketmaster picker; picking a match hands the event
 * to the parent. Past shows skip the lookup because Ticketmaster only
 * lists upcoming events.
 *
 * `next/navigation` is module-mocked so any transitive `useRouter()`
 * resolves outside an App Router context. The trpc mutation is passed
 * as a plain prop object, so no trpc provider is needed.
 */

import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { ChatParsedResult, TMResult } from '../../app/(app)/add/types';

mock.module('next/navigation', {
  namedExports: {
    useRouter: () => ({ push: () => {}, back: () => {}, replace: () => {} }),
  },
});

let AddShowChatMod: typeof import('../add/AddShowChat');
before(async () => {
  AddShowChatMod = await import('../add/AddShowChat');
});
beforeEach(() => cleanup());

const futureParsed: ChatParsedResult = {
  headliner: 'Radiohead',
  venue_hint: 'MSG',
  date_hint: '2099-12-31',
  seat_hint: 'Sec 204',
  kind_hint: 'concert',
};

const pastParsed: ChatParsedResult = {
  headliner: 'Radiohead',
  venue_hint: 'MSG',
  date_hint: '2000-01-01',
  seat_hint: null,
  kind_hint: 'concert',
};

const futureMatch: TMResult = {
  tmEventId: 'evt1',
  name: 'Radiohead at Madison Square Garden',
  date: '2099-12-31',
  venueName: 'Madison Square Garden',
  venueCity: 'New York',
  venueState: 'NY',
  venueCountry: 'US',
  venueTmId: 'tmv1',
  venueLat: 40.75,
  venueLng: -73.99,
  kind: 'concert',
  performers: [{ name: 'Radiohead', tmAttractionId: 'att1', imageUrl: null }],
};

function makeProps(opts: {
  parsed: ChatParsedResult;
  matches?: TMResult[];
  searchTMEvents?: (args: unknown) => Promise<TMResult[]>;
  onTmEventSelected?: (result: TMResult, seatHint: string | null) => void;
  onParsed?: (result: ChatParsedResult) => string[];
  askAi?: () => Promise<boolean>;
  onClose?: () => void;
}) {
  return {
    open: true,
    onClose: opts.onClose ?? (() => {}),
    askAi: opts.askAi ?? (async () => true),
    parseChat: { isPending: false, mutateAsync: async () => opts.parsed },
    festivalFlowPhase: 'idle',
    onFestivalFile: () => {},
    searchTMEvents:
      opts.searchTMEvents ?? (async () => opts.matches ?? []),
    onTmEventSelected: opts.onTmEventSelected ?? (() => {}),
    onParsed: opts.onParsed ?? (() => ['kind', 'headliner', 'venue', 'date', 'seat']),
  } as unknown as Parameters<typeof AddShowChatMod.AddShowChat>[0];
}

function send(
  el: { getByPlaceholderText: (m: RegExp) => HTMLElement; getByText: (m: string) => HTMLElement },
  text: string,
) {
  fireEvent.change(el.getByPlaceholderText(/Describe your show/), {
    target: { value: text },
  });
  fireEvent.click(el.getByText('Send'));
}

describe('AddShowChat — fills the form', () => {
  it('hands the parse to the form and says what it filled', async () => {
    const onParsed = mock.fn((_r: ChatParsedResult) => ['headliner', 'venue', 'date']);
    const view = render(
      <AddShowChatMod.AddShowChat {...makeProps({ parsed: pastParsed, onParsed })} />,
    );
    send(view, 'Saw Radiohead at MSG on Jan 1 2000');

    await view.findByText(/Filled in the form: Radiohead · MSG · 2000-01-01/);
    assert.equal(onParsed.mock.calls.length, 1);
    assert.equal(onParsed.mock.calls[0]!.arguments[0]!.headliner, 'Radiohead');
    cleanup();
  });

  it('has no separate save button', async () => {
    const view = render(<AddShowChatMod.AddShowChat {...makeProps({ parsed: pastParsed })} />);
    send(view, 'Saw Radiohead at MSG on Jan 1 2000');
    await view.findByText(/Filled in the form/);
    assert.equal(view.queryByText('Confirm & Save'), null);
    cleanup();
  });

  it('sends nothing and keeps the text when the user says no to AI', async () => {
    const props = makeProps({ parsed: pastParsed, askAi: async () => false });
    const mutateAsync = mock.fn(async () => pastParsed);
    (props.parseChat as unknown as { mutateAsync: unknown }).mutateAsync = mutateAsync;
    const view = render(<AddShowChatMod.AddShowChat {...props} />);
    send(view, 'Saw Radiohead at MSG');
    await act(() => new Promise((r) => setTimeout(r, 0)));
    assert.equal(mutateAsync.mock.calls.length, 0);
    const box = view.getByPlaceholderText(/Describe your show/) as HTMLTextAreaElement;
    assert.equal(box.value, 'Saw Radiohead at MSG');
    cleanup();
  });

  it('takes the focus when opened, and closing it keeps the thread', async () => {
    const onClose = mock.fn();
    const props = makeProps({ parsed: pastParsed, onClose });
    const view = render(<AddShowChatMod.AddShowChat {...props} open={false} />);
    const box = view.getByPlaceholderText(/Describe your show/);
    assert.notEqual(document.activeElement, box);
    view.rerender(<AddShowChatMod.AddShowChat {...props} />);
    assert.equal(document.activeElement, box);

    send(view, 'Saw Radiohead at MSG on Jan 1 2000');
    await view.findByText(/Filled in the form/);
    fireEvent.click(view.getByLabelText('Close chat'));
    assert.equal(onClose.mock.calls.length, 1);
    view.rerender(<AddShowChatMod.AddShowChat {...props} open={false} />);
    view.rerender(<AddShowChatMod.AddShowChat {...props} />);
    assert.ok(view.getByText(/Filled in the form/));
    cleanup();
  });
});

describe('AddShowChat — keyboard', () => {
  it('passes the visible height to the thread cap and follows resizes', () => {
    const vv = Object.assign(new EventTarget(), { height: 812.4 });
    const original = Object.getOwnPropertyDescriptor(window, 'visualViewport');
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
    try {
      const view = render(<AddShowChatMod.AddShowChat {...makeProps({ parsed: pastParsed })} />);
      const root = view.getByTestId('add-chat');
      assert.equal(root.style.getPropertyValue('--add-visible-h'), '812px');
      vv.height = 438;
      act(() => {
        vv.dispatchEvent(new Event('resize'));
      });
      assert.equal(root.style.getPropertyValue('--add-visible-h'), '438px');
      cleanup();
    } finally {
      if (original) Object.defineProperty(window, 'visualViewport', original);
      else delete (window as { visualViewport?: unknown }).visualViewport;
    }
  });

  it('leaves the cap on dvh where visualViewport is missing', () => {
    const view = render(<AddShowChatMod.AddShowChat {...makeProps({ parsed: pastParsed })} />);
    assert.equal(view.getByTestId('add-chat').style.getPropertyValue('--add-visible-h'), '');
    cleanup();
  });
});

describe('AddShowChat — overlapping sends', () => {
  it('drops a reply that lands after a newer message was sent', async () => {
    let releaseFirst: (r: ChatParsedResult) => void = () => {};
    const first = new Promise<ChatParsedResult>((r) => (releaseFirst = r));
    const second: ChatParsedResult = { ...pastParsed, headliner: 'Wolf Parade' };
    const replies = [first, Promise.resolve(second)];
    const onParsed = mock.fn((_r: ChatParsedResult) => ['headliner']);
    const props = makeProps({ parsed: pastParsed, onParsed });
    (props.parseChat as unknown as { mutateAsync: () => Promise<ChatParsedResult> }).mutateAsync =
      () => replies.shift()!;
    const view = render(<AddShowChatMod.AddShowChat {...props} />);

    send(view, 'Radiohead');
    await view.findByText('Radiohead');
    send(view, 'Wolf Parade');
    await view.findByText(/Filled in the form: Wolf Parade/);
    releaseFirst(pastParsed);
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(onParsed.mock.calls.length, 1);
    assert.equal(onParsed.mock.calls[0]!.arguments[0]!.headliner, 'Wolf Parade');
    cleanup();
  });

  it('sends the local calendar day with each message', async () => {
    const calls: unknown[] = [];
    const props = makeProps({ parsed: pastParsed });
    (props.parseChat as unknown as { mutateAsync: (a: unknown) => Promise<ChatParsedResult> }).mutateAsync =
      async (args) => {
        calls.push(args);
        return pastParsed;
      };
    const view = render(<AddShowChatMod.AddShowChat {...props} />);
    send(view, 'Wolf Parade Feb 7');
    await view.findByText(/Filled in the form/);
    assert.match(String((calls[0] as { clientToday?: string }).clientToday), /^\d{4}-\d{2}-\d{2}$/);
    cleanup();
  });
});

describe('describeFill', () => {
  const NOW = new Date(2026, 11, 9, 12);

  it('says an upcoming date goes to Upcoming', () => {
    const text = AddShowChatMod.describeFill(
      { ...futureParsed, date_hint: '2027-02-07' },
      ['headliner', 'date'],
      NOW,
    );
    assert.match(text, /That's in 60 days, so it goes to Upcoming\./);
  });

  it('says a past date goes to the Logbook', () => {
    const text = AddShowChatMod.describeFill(
      { ...pastParsed, date_hint: '2026-12-06' },
      ['headliner', 'date'],
      NOW,
    );
    assert.match(text, /That's 3 days ago, so it goes to Logbook\./);
  });

  it('asks for a name when the parse has none', () => {
    const text = AddShowChatMod.describeFill({ ...pastParsed, headliner: null }, ['date']);
    assert.match(text, /Who's playing/);
  });

  it('asks for a date when none was filled', () => {
    const text = AddShowChatMod.describeFill(pastParsed, ['headliner']);
    assert.match(text, /didn't catch a date/);
    assert.doesNotMatch(text, /Pick the matching venue/);
  });
});

describe('AddShowChat — Ticketmaster matching', () => {
  it('offers TM matches for an upcoming show and hands a pick to the form', async () => {
    const onTmEventSelected = mock.fn();
    const view = render(
      <AddShowChatMod.AddShowChat
        {...makeProps({ parsed: futureParsed, matches: [futureMatch], onTmEventSelected })}
      />,
    );
    send(view, 'Going to see Radiohead at MSG on Dec 31 2099');

    const matchName = await view.findByText('Radiohead at Madison Square Garden');
    fireEvent.click(matchName.closest('button')!);

    assert.equal(onTmEventSelected.mock.calls.length, 1);
    const [picked, seat] = onTmEventSelected.mock.calls[0]!.arguments;
    assert.equal((picked as TMResult).tmEventId, 'evt1');
    assert.equal(seat, 'Sec 204');
    cleanup();
  });

  it('skips the Ticketmaster lookup for a past show', async () => {
    const searchTMEvents = mock.fn(async () => [] as TMResult[]);
    const view = render(
      <AddShowChatMod.AddShowChat {...makeProps({ parsed: pastParsed, searchTMEvents })} />,
    );
    send(view, 'Saw Radiohead at MSG on Jan 1 2000');

    await view.findByText(/Filled in the form/);
    assert.equal(searchTMEvents.mock.calls.length, 0);
    cleanup();
  });

  it('keeps the filled form when the user rejects all matches', async () => {
    const view = render(
      <AddShowChatMod.AddShowChat
        {...makeProps({ parsed: futureParsed, matches: [futureMatch] })}
      />,
    );
    send(view, 'Going to see Radiohead at MSG on Dec 31 2099');

    await view.findByText('Radiohead at Madison Square Garden');
    fireEvent.click(view.getByText('None of these'));
    await view.findByText(/The form keeps what you told me/);
    assert.equal(view.queryByText('Radiohead at Madison Square Garden'), null);
    cleanup();
  });
});

describe('AddShowChat — daily limit', () => {
  const limitError = (limit: string) =>
    Object.assign(new Error('Daily limit reached.'), {
      data: { dailyLimit: { limit, resetsAt: '2026-12-13T00:00:00.000Z' } },
    });

  it('shows the daily-limit notice instead of the generic parse failure', async () => {
    const props = makeProps({ parsed: pastParsed });
    (props.parseChat as unknown as { mutateAsync: () => Promise<ChatParsedResult> }).mutateAsync =
      async () => {
        throw limitError('ai');
      };
    const view = render(<AddShowChatMod.AddShowChat {...props} />);
    send(view, 'Saw Radiohead at MSG on Jan 1 2000');

    const notice = await view.findByTestId('daily-limit-notice');
    assert.equal(notice.getAttribute('role'), 'status');
    assert.match(notice.textContent ?? '', /Daily limit reached/);
    assert.match(notice.textContent ?? '', /AI-assisted features are paused until/);
    assert.match(notice.textContent ?? '', /fill in the form by hand/);
    assert.equal(view.queryByText(/trouble understanding/), null);
    cleanup();
  });

  it('keeps the generic message for any other parse failure', async () => {
    const props = makeProps({ parsed: pastParsed });
    (props.parseChat as unknown as { mutateAsync: () => Promise<ChatParsedResult> }).mutateAsync =
      async () => {
        throw new Error('boom');
      };
    const view = render(<AddShowChatMod.AddShowChat {...props} />);
    send(view, 'Saw Radiohead at MSG on Jan 1 2000');
    await view.findByText(/trouble understanding/);
    assert.equal(view.queryByTestId('daily-limit-notice'), null);
    cleanup();
  });

  it('says so when the Ticketmaster lookup is at its limit, with the form still filled', async () => {
    const view = render(
      <AddShowChatMod.AddShowChat
        {...makeProps({
          parsed: futureParsed,
          searchTMEvents: async () => {
            throw limitError('ticketmaster');
          },
        })}
      />,
    );
    send(view, 'Going to see Radiohead at MSG on Dec 31 2099');
    await view.findByText(/Filled in the form/);
    const notice = await view.findByTestId('daily-limit-notice');
    assert.match(notice.textContent ?? '', /Ticketmaster lookups are paused until/);
    cleanup();
  });
});

describe('AddShowChat — dock scroll padding', () => {
  it('tracks the dock under 900, falls back to the scroller padding when not docked, and cleans up', () => {
    const scroller = document.createElement('div');
    scroller.className = 'app-shell__content';
    scroller.style.paddingBottom = '72px';
    const dock = document.createElement('div');
    dock.className = 'add-assist';
    dock.style.position = 'sticky';
    dock.style.bottom = '10px';
    scroller.appendChild(dock);
    document.body.appendChild(scroller);

    const observers: Array<() => void> = [];
    const disconnected: number[] = [];
    const original = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      constructor(cb: () => void) {
        observers.push(cb);
      }
      observe() {}
      disconnect() {
        disconnected.push(1);
      }
    };
    try {
      const view = render(<AddShowChatMod.AddShowChat {...makeProps({ parsed: pastParsed })} />, {
        container: dock,
      });
      // jsdom boxes are 0 tall: 0 + 10 (sticky bottom) + 72 + 12.
      assert.equal(scroller.style.getPropertyValue('--add-dock-space'), '94px');

      // A short window: the dock stops sticking. The property stays set
      // (to the scroller padding) so the 330px CSS fallback never applies.
      dock.style.position = 'static';
      act(() => {
        window.dispatchEvent(new window.Event('resize'));
      });
      assert.equal(scroller.style.getPropertyValue('--add-dock-space'), '84px');

      dock.style.position = 'sticky';
      act(() => observers[0]!());
      assert.equal(scroller.style.getPropertyValue('--add-dock-space'), '94px');

      view.unmount();
      assert.equal(scroller.style.getPropertyValue('--add-dock-space'), '');
      assert.equal(disconnected.length, 1);
    } finally {
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = original;
      scroller.remove();
      cleanup();
    }
  });
});

describe('AddShowChat — textarea auto-grow', () => {
  it('grows on suggestion chip click and multiline typing, capped at 120px', () => {
    const view = render(<AddShowChatMod.AddShowChat {...makeProps({ parsed: pastParsed })} />);
    const box = view.getByPlaceholderText(/Describe your show/) as HTMLTextAreaElement;

    let fakeScrollHeight = 40;
    Object.defineProperty(box, 'scrollHeight', {
      configurable: true,
      get: () => fakeScrollHeight,
    });

    // Clicking a suggestion chip populates multi-line text -> grows to 64px, no scrollbar.
    fakeScrollHeight = 64;
    fireEvent.click(view.getAllByTestId('chat-suggestion')[0]!);
    assert.equal(box.value, 'Phoebe Bridgers at the Greek 8/15 GA');
    assert.equal(box.style.height, '64px');
    assert.equal(box.style.overflowY, 'hidden');

    // Very long text caps at 120px and enables vertical scrolling.
    fakeScrollHeight = 180;
    fireEvent.change(box, { target: { value: 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6' } });
    assert.equal(box.style.height, '120px');
    assert.equal(box.style.overflowY, 'auto');

    cleanup();
  });
});
