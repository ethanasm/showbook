import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { cleanup, fireEvent, render } from '@testing-library/react';

type Ticket = {
  id: string;
  receivedAt: Date;
  duplicate: boolean;
  headliner: string;
  production_name: string | null;
  venue_name: string | null;
  venue_city: string | null;
  venue_state: string | null;
  date: string | null;
  seat: string | null;
  price: string | null;
  ticket_count: number | null;
  kind_hint: string | null;
  confidence: string;
};
type Confirmation = {
  id: string;
  receivedAt: Date;
  code: string | null;
  url: string | null;
  requester: string | null;
};
type Status = {
  configured: boolean;
  address: string | null;
  dailyCap: number;
  receivedToday: number;
  lastReceivedAt: Date | null;
  lastStatus: string | null;
};

const ADDRESS = 'tickets+abcdefghijklmnopqrstuvwx@in.example.test';

const state: {
  status: Status | undefined;
  tickets: Ticket[];
  confirmation: Confirmation | null;
  updates: unknown[];
  unread: unknown[];
  pendingOptions: { enabled?: boolean; refetchInterval?: number | false } | undefined;
  pendingMutations: Set<string>;
  calls: Array<[string, unknown]>;
  invalidated: string[];
  toasts: Array<[string, string]>;
  copied: string[];
} = {
  status: undefined,
  tickets: [],
  updates: [],
  unread: [],
  confirmation: null,
  pendingOptions: undefined,
  pendingMutations: new Set(),
  calls: [],
  invalidated: [],
  toasts: [],
  copied: [],
};

type MutationOptions = {
  onSuccess?: (result: never) => void;
  onError?: (err: { message: string }) => void;
};
const options: Record<string, MutationOptions> = {};

function mutation(name: string) {
  return {
    useMutation: (opts: MutationOptions) => {
      options[name] = opts;
      return {
        isPending: state.pendingMutations.has(name),
        mutate: (input?: unknown) => state.calls.push([name, input]),
      };
    },
  };
}
const invalidate = (name: string) => ({
  invalidate: async () => {
    state.invalidated.push(name);
  },
});

mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({
        emailForwarding: {
          status: invalidate('status'),
          pending: invalidate('pending'),
          pendingCount: invalidate('pendingCount'),
        },
        shows: invalidate('shows'),
      }),
      emailForwarding: {
        status: { useQuery: () => ({ data: state.status }) },
        pending: {
          useQuery: (_input: undefined, opts: typeof state.pendingOptions) => {
            state.pendingOptions = opts;
            return {
              data: opts?.enabled
                ? { tickets: state.tickets, updates: state.updates, unread: state.unread, confirmation: state.confirmation }
                : undefined,
            };
          },
        },
        enable: mutation('enable'),
        rotate: mutation('rotate'),
        disable: mutation('disable'),
        importTickets: mutation('importTickets'),
        dismiss: mutation('dismiss'),
        dismissConfirmation: mutation('dismissConfirmation'),
      },
    },
  },
});
mock.module('@/lib/sidebar-counts', {
  namedExports: {
    useInvalidateSidebarCounts: () => async () => {
      state.invalidated.push('sidebar');
    },
  },
});
// By resolved path: the component loads sonner's CommonJS build, which a
// bare-specifier mock (resolved as an import) would miss.
mock.module(pathToFileURL(require.resolve('sonner')).href, {
  namedExports: {
    toast: {
      success: (message: string) => state.toasts.push(['success', message]),
      error: (message: string) => state.toasts.push(['error', message]),
    },
  },
});

function ticket(id: string, patch: Partial<Ticket> = {}): Ticket {
  return {
    id,
    receivedAt: new Date('2026-12-10T12:00:00Z'),
    duplicate: false,
    headliner: `Band ${id}`,
    production_name: null,
    venue_name: 'Example Hall',
    venue_city: 'NYC',
    venue_state: 'NY',
    date: '2027-03-04',
    seat: 'GA',
    price: '40.00',
    ticket_count: 2,
    kind_hint: 'concert',
    confidence: 'high',
    ...patch,
  };
}

const on: Status = {
  configured: true,
  address: ADDRESS,
  dailyCap: 25,
  receivedToday: 3,
  lastReceivedAt: null,
  lastStatus: null,
};
const off: Status = { ...on, address: null, receivedToday: 0 };

let Mod: typeof import('../preferences/EmailForwarding');
before(async () => {
  Mod = await import('../preferences/EmailForwarding');
});

beforeEach(() => {
  cleanup();
  state.status = on;
  state.tickets = [];
  state.updates = [];
  state.confirmation = null;
  state.pendingOptions = undefined;
  state.pendingMutations = new Set();
  state.calls = [];
  state.invalidated = [];
  state.toasts = [];
  state.copied = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        state.copied.push(text);
      },
    },
  });
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('TicketEmailsRow', () => {
  it('renders nothing while loading or when the server has no inbound domain', () => {
    state.status = undefined;
    const { container, rerender } = render(<Mod.TicketEmailsRow />);
    assert.equal(container.innerHTML, '');
    assert.equal(state.pendingOptions?.enabled, false);
    state.status = { ...off, configured: false };
    rerender(<Mod.TicketEmailsRow />);
    assert.equal(container.innerHTML, '');
  });

  it('keeps tickets reviewable on a server that lost its inbound domain', () => {
    state.status = { ...off, configured: false };
    state.tickets = [ticket('a')];
    state.confirmation = { id: 'c1', receivedAt: new Date(), code: '123', url: null, requester: null };
    const { getByTestId, getByText, queryByTestId } = render(<Mod.TicketEmailsRow />);
    assert.ok(getByTestId('forwarding-pending'));
    assert.ok(getByText(/not set up on this server any more/));
    // Nothing that needs the server configured.
    assert.equal(queryByTestId('forwarding-enable'), null);
    assert.equal(queryByTestId('forwarding-confirmation'), null);
    fireEvent.click(getByText('Add selected (1)'));
    assert.equal(state.calls[0]![0], 'importTickets');
  });

  it('says its state in the closed row, and opens on a tap', () => {
    const detail = () =>
      document.querySelector('.set-line__detail')?.textContent;
    const { getByRole, getByTestId, rerender } = render(<Mod.TicketEmailsRow />);
    const row = getByRole('button', { name: /^Ticket emails/ });
    assert.equal(detail(), 'Forwarding is on');
    assert.equal(getByTestId('forwarding-address').closest('[hidden]') !== null, true);
    fireEvent.click(row);
    assert.equal(row.getAttribute('aria-expanded'), 'true');
    assert.equal(getByTestId('forwarding-address').closest('[hidden]'), null);

    state.tickets = [ticket('a')];
    rerender(<Mod.TicketEmailsRow />);
    assert.equal(detail(), '1 ticket to review');
    state.confirmation = { id: 'c1', receivedAt: new Date(), code: '1', url: null, requester: null };
    rerender(<Mod.TicketEmailsRow />);
    assert.equal(detail(), 'Gmail is asking to confirm');
    state.status = off;
    state.tickets = [];
    state.confirmation = null;
    rerender(<Mod.TicketEmailsRow />);
    assert.equal(detail(), 'Forwarding is off');
  });

  it('lists an email that could not be read, with its own page', () => {
    state.unread = [{ id: 'u1', receivedAt: new Date() }];
    const { getByTestId, getByRole } = render(<Mod.TicketEmailsRow />);
    fireEvent.click(getByRole('button', { name: /^Ticket emails/ }));
    assert.equal(document.querySelector('.set-line__detail')?.textContent, '1 to review');
    assert.match(getByTestId('forwarding-unread').textContent ?? '', /Still waiting for detailsReceived /);
    assert.equal(getByRole('link', { name: /^Open the email, received/ }).getAttribute('href'), '/add/email/u1');
  });

  it('lists news about a show, each with its own page, and never a code', () => {
    const about = { receivedAt: new Date(), headliner: 'North Coast', production_name: null, venue_name: 'The Independent' };
    state.unread = [];
    state.updates = [
      { ...about, id: 'n1', kind: 'sale', hasCode: true },
      { ...about, id: 'n2', kind: 'info', production_name: 'Come From Away' },
    ];
    const { getByTestId, getByRole, queryByTestId } = render(<Mod.TicketEmailsRow />);
    fireEvent.click(getByRole('button', { name: /^Ticket emails/ }));
    assert.equal(document.querySelector('.set-line__detail')?.textContent, '2 to review');
    assert.match(getByTestId('forwarding-news').textContent ?? '', /North CoastPresale, The Independent/);
    assert.equal(getByRole('link', { name: 'Review presale for North Coast' }).getAttribute('href'), '/add/news/n1');
    assert.equal(getByRole('link', { name: 'Review venue message for Come From Away' }).getAttribute('href'), '/add/news/n2');
    assert.equal(queryByTestId('forwarding-pending'), null);
  });

  it('arrives open from a link to it', () => {
    window.location.hash = '#email-forwarding';
    try {
      const { getByRole } = render(<Mod.TicketEmailsRow />);
      const row = getByRole('button', { name: /^Ticket emails/ });
      assert.equal(row.getAttribute('aria-expanded'), 'true');
    } finally {
      window.location.hash = '';
    }
  });

  it('asks before creating an address, naming Groq', () => {
    state.status = off;
    const { getByTestId, getByText, queryByTestId } = render(<Mod.TicketEmailsRow />);
    assert.ok(getByText('Groq'));
    assert.ok(getByText('privacy policy'));
    assert.equal(queryByTestId('forwarding-address'), null);
    // No address yet, so nothing to poll for.
    assert.equal(state.pendingOptions?.refetchInterval, false);
    fireEvent.click(getByTestId('forwarding-enable'));
    assert.deepEqual(state.calls, [['enable', undefined]]);
    options.enable!.onSuccess?.(undefined as never);
    assert.deepEqual(state.invalidated, ['status', 'pending', 'pendingCount']);
  });

  it('shows a pending label while turning on', () => {
    state.status = off;
    state.pendingMutations.add('enable');
    const { getByTestId } = render(<Mod.TicketEmailsRow />);
    assert.equal(getByTestId('forwarding-enable').textContent, 'Turning on…');
    assert.equal(getByTestId('forwarding-enable').hasAttribute('disabled'), true);
  });

  it('shows the address, today’s usage and how to use it, and copies it', async () => {
    const { getByTestId, getByText } = render(<Mod.TicketEmailsRow />);
    assert.equal(getByTestId('forwarding-address').textContent, ADDRESS);
    assert.ok(getByText(/3 of 25 emails used today/));
    assert.ok(getByText('Forward one email'));
    assert.ok(getByText('Forward automatically from Gmail'));
    assert.ok(getByText(/ticketmaster\.com OR axs\.com/));
    assert.equal(state.pendingOptions?.refetchInterval, 20_000);

    fireEvent.click(getByText('Copy'));
    await flush();
    assert.deepEqual(state.copied, [ADDRESS]);
    assert.deepEqual(state.toasts, [['success', 'Address copied']]);
  });

  it('says so when the clipboard is unavailable', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error('denied');
        },
      },
    });
    const { getByText } = render(<Mod.TicketEmailsRow />);
    fireEvent.click(getByText('Copy'));
    await flush();
    assert.equal(state.toasts[0]![0], 'error');
  });

  it('shows Gmail’s confirmation code and link, and clears it', () => {
    state.confirmation = {
      id: 'c1',
      receivedAt: new Date(),
      code: '123456789',
      url: 'https://mail-settings.google.com/mail/vf-abc',
      requester: 'someone@gmail.test',
    };
    const { getByTestId, getByText } = render(<Mod.TicketEmailsRow />);
    const callout = getByTestId('forwarding-confirmation');
    assert.match(callout.textContent ?? '', /someone@gmail\.test asked to forward mail here/);
    assert.match(callout.textContent ?? '', /Enter this code in Gmail, or open the link\./);
    assert.ok(getByText('123456789'));
    const link = getByText('Open confirmation link').closest('a');
    assert.equal(link?.getAttribute('href'), 'https://mail-settings.google.com/mail/vf-abc');
    assert.equal(link?.getAttribute('target'), '_blank');
    fireEvent.click(getByText('Done'));
    assert.deepEqual(state.calls, [['dismissConfirmation', { id: 'c1' }]]);
    options.dismissConfirmation!.onSuccess?.(undefined as never);
    assert.ok(state.invalidated.includes('pending'));
  });

  it('copes with a confirmation that has only a code, or only a link', () => {
    state.confirmation = { id: 'c1', receivedAt: new Date(), code: '42', url: null, requester: null };
    const { getByTestId, queryByText, rerender } = render(<Mod.TicketEmailsRow />);
    assert.match(getByTestId('forwarding-confirmation').textContent ?? '', /Enter this code in Gmail\./);
    assert.equal(queryByText('Open confirmation link'), null);

    state.confirmation = {
      id: 'c2',
      receivedAt: new Date(),
      code: null,
      url: 'https://mail-settings.google.com/mail/vf-abc',
      requester: null,
    };
    rerender(<Mod.TicketEmailsRow />);
    assert.match(getByTestId('forwarding-confirmation').textContent ?? '', /Open the link to confirm\./);
  });

  it('lists forwarded tickets, pre-ticks the new ones, and adds the ticked ones', () => {
    state.tickets = [
      ticket('a'),
      ticket('b', { duplicate: true }),
      ticket('c', { production_name: 'The Musical', price: null }),
    ];
    const { getByTestId, getByText, getAllByRole } = render(<Mod.TicketEmailsRow />);
    assert.match(getByTestId('forwarding-pending').textContent ?? '', /3 forwarded tickets to review/);
    const links = getByTestId('forwarding-pending').querySelectorAll('a');
    assert.deepEqual([...links].map((a) => a.getAttribute('href')), state.tickets.map((t) => `/add/import/${t.id}`));
    assert.ok(getByText('Already added'));
    assert.ok(getByText('The Musical'));
    const boxes = getAllByRole('checkbox', { hidden: true }) as HTMLInputElement[];
    assert.deepEqual(boxes.map((b) => b.checked), [true, false, true]);
    assert.ok(getByText('Add selected (2)'));

    // Untick one, tick the duplicate anyway.
    fireEvent.click(boxes[0]!);
    fireEvent.click(boxes[1]!);
    fireEvent.click(getByText('Add selected (2)'));
    const [name, input] = state.calls[0]!;
    assert.equal(name, 'importTickets');
    assert.deepEqual((input as { ids: string[] }).ids, ['b', 'c']);
    assert.match((input as { clientToday: string }).clientToday, /^\d{4}-\d{2}-\d{2}$/);

    options.importTickets!.onSuccess?.({ imported: 1, failed: 1, missing: 0 } as never);
    assert.deepEqual(state.toasts, [
      ['success', '1 show added'],
      ['error', '1 could not be added. Try again, or dismiss.'],
    ]);
    assert.ok(state.invalidated.includes('shows'));
    assert.ok(state.invalidated.includes('sidebar'));

    state.toasts = [];
    options.importTickets!.onSuccess?.({ imported: 2, failed: 0, missing: 0 } as never);
    assert.deepEqual(state.toasts, [['success', '2 shows added']]);
    state.toasts = [];
    options.importTickets!.onSuccess?.({ imported: 0, failed: 0, missing: 2 } as never);
    assert.deepEqual(state.toasts, []);
  });

  it('asks for the date of a ticket that came without one before adding it', () => {
    state.tickets = [ticket('a'), ticket('b', { date: null })];
    const { getByText, getByLabelText, getAllByRole } = render(<Mod.TicketEmailsRow />);
    const boxes = () => getAllByRole('checkbox', { hidden: true }) as HTMLInputElement[];
    assert.deepEqual(boxes().map((b) => b.checked), [true, false]);

    // Ticked by hand, it still can't be added without a date.
    fireEvent.click(boxes()[1]!);
    assert.ok(getByText('Add selected (1)'));
    fireEvent.click(boxes()[1]!);
    fireEvent.click(boxes()[1]!);

    fireEvent.change(getByLabelText('Date of Band b'), { target: { value: '2027-05-06' } });
    fireEvent.click(getByText('Add selected (2)'));
    const [, input] = state.calls[0] as [string, { ids: string[]; dates: Record<string, string> }];
    assert.deepEqual(input.ids, ['a', 'b']);
    assert.deepEqual(input.dates, { b: '2027-05-06' });
  });

  it('adds a selection larger than one call in batches, with one toast', () => {
    state.tickets = Array.from({ length: 120 }, (_, i) => ticket(`t${i}`));
    const { getByText } = render(<Mod.TicketEmailsRow />);
    fireEvent.click(getByText('Add selected (120)'));
    const sizes = () => state.calls.map(([, input]) => (input as { ids: string[] }).ids.length);
    assert.deepEqual(sizes(), [50]);

    options.importTickets!.onSuccess?.({ imported: 49, failed: 1, missing: 0 } as never);
    assert.deepEqual(sizes(), [50, 50]);
    assert.deepEqual(state.toasts, []);
    options.importTickets!.onSuccess?.({ imported: 50, failed: 0, missing: 0 } as never);
    assert.deepEqual(sizes(), [50, 50, 20]);
    assert.equal(state.invalidated.includes('shows'), false);
    options.importTickets!.onSuccess?.({ imported: 20, failed: 0, missing: 0 } as never);

    assert.deepEqual(sizes(), [50, 50, 20]);
    const sent = state.calls.flatMap(([, input]) => (input as { ids: string[] }).ids);
    assert.deepEqual(sent, state.tickets.map((t) => t.id));
    assert.deepEqual(state.toasts, [
      ['success', '119 shows added'],
      ['error', '1 could not be added. Try again, or dismiss.'],
    ]);
    assert.ok(state.invalidated.includes('shows'));
  });

  it('stops a batched add on an error and shows what is left', () => {
    state.tickets = Array.from({ length: 60 }, (_, i) => ticket(`t${i}`));
    const { getByText } = render(<Mod.TicketEmailsRow />);
    fireEvent.click(getByText('Add selected (60)'));
    options.importTickets!.onError?.({ message: 'Too many requests' });
    assert.deepEqual(state.toasts, [['error', 'Too many requests']]);
    assert.ok(state.invalidated.includes('pending'));
    // The batch that was waiting is dropped, and the totals start over.
    state.toasts = [];
    options.importTickets!.onSuccess?.({ imported: 2, failed: 0, missing: 0 } as never);
    assert.equal(state.calls.length, 1);
    assert.deepEqual(state.toasts, [['success', '2 shows added']]);
  });

  it('dismisses a large selection in batches', () => {
    state.tickets = Array.from({ length: 70 }, (_, i) => ticket(`t${i}`));
    const { getByText } = render(<Mod.TicketEmailsRow />);
    fireEvent.click(getByText('Dismiss'));
    const sizes = () => state.calls.map(([, input]) => (input as { ids: string[] }).ids.length);
    assert.deepEqual(sizes(), [50]);
    options.dismiss!.onSuccess?.(undefined as never);
    assert.deepEqual(sizes(), [50, 20]);
    assert.equal(state.invalidated.includes('pendingCount'), false);
    options.dismiss!.onSuccess?.(undefined as never);
    assert.ok(state.invalidated.includes('pendingCount'));

    state.calls = [];
    state.invalidated = [];
    fireEvent.click(getByText('Dismiss'));
    options.dismiss!.onError?.({ message: 'Nope' });
    assert.deepEqual(state.toasts.at(-1), ['error', 'Nope']);
    options.dismiss!.onSuccess?.(undefined as never);
    assert.equal(state.calls.length, 1);
  });

  it('dismisses the ticked tickets, and disables the actions with nothing ticked', () => {
    state.tickets = [ticket('a')];
    const { getByText, getAllByRole } = render(<Mod.TicketEmailsRow />);
    assert.ok(getByText('1 forwarded ticket to review'));
    fireEvent.click(getByText('Dismiss'));
    assert.deepEqual(state.calls, [['dismiss', { ids: ['a'] }]]);
    options.dismiss!.onSuccess?.(undefined as never);
    assert.ok(state.invalidated.includes('pendingCount'));

    fireEvent.click(getAllByRole('checkbox', { hidden: true })[0]!);
    assert.equal(getByText('Dismiss').hasAttribute('disabled'), true);
    assert.equal(getByText('Add selected (0)').hasAttribute('disabled'), true);
  });

  it('keeps waiting tickets reviewable after forwarding is turned off', () => {
    state.status = off;
    state.tickets = [ticket('a')];
    const { getByTestId, queryByText } = render(<Mod.TicketEmailsRow />);
    assert.ok(getByTestId('forwarding-pending'));
    assert.ok(getByTestId('forwarding-enable'));
    assert.equal(queryByText('New address'), null);
  });

  it('shows a busy label while adding', () => {
    state.tickets = [ticket('a')];
    state.pendingMutations.add('importTickets');
    const { getByText } = render(<Mod.TicketEmailsRow />);
    assert.equal(getByText('Adding…').hasAttribute('disabled'), true);
    assert.equal(getByText('Dismiss').hasAttribute('disabled'), true);
  });

  it('replaces the address only after a second, explicit press', () => {
    const { getAllByText, getByText, queryByText } = render(<Mod.TicketEmailsRow />);
    // The row label and its button share the text; the button is last.
    fireEvent.click(getAllByText('New address').at(-1)!);
    assert.deepEqual(state.calls, []);
    fireEvent.click(getByText('Keep it'));
    assert.equal(queryByText('Replace it'), null);

    fireEvent.click(getAllByText('New address').at(-1)!);
    fireEvent.click(getByText('Replace it'));
    assert.deepEqual(state.calls, [['rotate', undefined]]);
    options.rotate!.onSuccess?.(undefined as never);
    assert.equal(state.toasts[0]![0], 'success');
    assert.ok(state.invalidated.includes('status'));
  });

  it('shows a busy label while replacing', () => {
    state.pendingMutations.add('rotate');
    const { getAllByText, getByText } = render(<Mod.TicketEmailsRow />);
    fireEvent.click(getAllByText('New address').at(-1)!);
    assert.equal(getByText('Replacing…').hasAttribute('disabled'), true);
  });

  it('turns forwarding off, and surfaces a server error as a toast', () => {
    const { getAllByText } = render(<Mod.TicketEmailsRow />);
    fireEvent.click(getAllByText('Turn off').at(-1)!);
    assert.deepEqual(state.calls, [['disable', undefined]]);
    options.disable!.onSuccess?.(undefined as never);
    assert.deepEqual(state.toasts, [['success', 'Email forwarding turned off']]);
    options.disable!.onError?.({ message: 'Too many requests' });
    assert.deepEqual(state.toasts.at(-1), ['error', 'Too many requests']);
  });
});
