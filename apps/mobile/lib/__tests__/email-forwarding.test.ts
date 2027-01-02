import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FORWARD_ONE_STEPS,
  GMAIL_AUTO_FORWARD_STEPS,
  GMAIL_FILTER_EXAMPLE,
  GROQ_DISCLOSURE,
  bannerText,
  buildPickerFlow,
  confirmationLine,
  importToast,
  importableIds,
  isSelected,
  localDay,
  pendingHeading,
  selectedIds,
  selectionCounts,
  setAllSelected,
  isReviewRoute,
  unreadRoute,
  newsRoute,
  shouldAnnounce,
  ticketRoute,
  toPickerTicket,
  ticketEmailsRow,
  toggleSelection,
  usageLine,
  type ForwardedTicket,
} from '../email-forwarding';

function ticket(id: string, patch: Partial<ForwardedTicket> = {}): ForwardedTicket {
  return {
    id,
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

describe('email forwarding copy', () => {
  it('names Groq before the user turns it on', () => {
    assert.match(GROQ_DISCLOSURE, /Groq/);
    assert.match(GROQ_DISCLOSURE, /presale times and codes/);
    assert.match(GROQ_DISCLOSURE, /not the email/);
  });

  it('walks through both ways of forwarding', () => {
    assert.equal(FORWARD_ONE_STEPS.length, 2);
    assert.equal(GMAIL_AUTO_FORWARD_STEPS.length, 3);
    assert.ok(GMAIL_AUTO_FORWARD_STEPS[2]!.includes(GMAIL_FILTER_EXAMPLE));
    assert.match(GMAIL_AUTO_FORWARD_STEPS[1]!, /confirmation code/);
  });

  it('describes the Me row', () => {
    const email = '/integrations/email';
    assert.deepEqual(ticketEmailsRow(false, undefined, 0), {
      detail: 'Available when online',
      route: email,
    });
    assert.deepEqual(ticketEmailsRow(true, undefined, 0), { detail: 'Checking…', route: email });
    const noMail = { configured: false, address: null };
    assert.deepEqual(ticketEmailsRow(true, noMail, 0), {
      detail: 'Scan Gmail for tickets',
      route: '/integrations/gmail',
    });
    // Tickets from before the server lost its inbound domain stay reachable.
    assert.deepEqual(ticketEmailsRow(true, noMail, 3), { detail: '3 to review', route: email });
    const off = { configured: true, address: null };
    const on = { configured: true, address: 'a@b.test' };
    assert.equal(ticketEmailsRow(true, off, 0).detail, 'Forwarding is off');
    assert.equal(ticketEmailsRow(true, on, 0).detail, 'Forwarding is on');
    assert.equal(ticketEmailsRow(true, on, 2).detail, '2 to review');
    // Tickets can still be waiting after forwarding is turned off.
    assert.equal(ticketEmailsRow(true, off, 1).detail, '1 to review');
  });

  it('pluralises counts', () => {
    assert.equal(usageLine(3, 25), '3 of 25 emails used today');
    assert.equal(pendingHeading(1), '1 forwarded ticket to review');
    assert.equal(pendingHeading(4), '4 forwarded tickets to review');
    assert.equal(bannerText(1), '1 forwarded email is waiting for review');
    assert.equal(bannerText(2), '2 forwarded emails are waiting for review');
  });

  it('announces only when more tickets are waiting than last time', () => {
    assert.deepEqual(['/integrations/email', ticketRoute('t1'), newsRoute('n1'), unreadRoute('u1'), '/shows'].map(isReviewRoute), [true, true, true, true, false]);
    assert.equal(shouldAnnounce(0, 0), false);
    assert.equal(shouldAnnounce(2, 0), true);
    assert.equal(shouldAnnounce(2, 2), false);
    assert.equal(shouldAnnounce(1, 2), false);
    assert.equal(shouldAnnounce(3, 2), true);
    assert.equal(shouldAnnounce(3, 2, true), false);
  });

  it('explains the Gmail confirmation with whatever it has', () => {
    const base = { id: 'c', code: null, url: null, requester: null };
    assert.equal(
      confirmationLine({ ...base, code: '123', url: 'https://x.test', requester: 'me@gmail.test' }),
      'me@gmail.test asked to forward mail here. Enter this code in Gmail, or open the link.',
    );
    assert.equal(confirmationLine({ ...base, code: '123' }), 'Enter this code in Gmail.');
    assert.equal(confirmationLine({ ...base, url: 'https://x.test' }), 'Open the link to confirm.');
  });

  it('formats the import result', () => {
    assert.deepEqual(importToast({ imported: 1, failed: 0 }), { kind: 'success', text: 'Imported 1 show' });
    assert.deepEqual(importToast({ imported: 3, failed: 0 }), { kind: 'success', text: 'Imported 3 shows' });
    assert.deepEqual(importToast({ imported: 2, failed: 1 }), { kind: 'info', text: 'Imported 2 · 1 failed' });
    assert.deepEqual(importToast({ imported: 0, failed: 1 }), { kind: 'error', text: "Couldn't add 1 show" });
    assert.deepEqual(importToast({ imported: 0, failed: 2 }), { kind: 'error', text: "Couldn't add 2 shows" });
    assert.equal(importToast({ imported: 0, failed: 0 }), null);
  });

  it('gives the device’s calendar day', () => {
    assert.equal(localDay(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
    assert.equal(localDay(new Date(2026, 11, 12, 0, 0)), '2026-12-12');
    assert.match(localDay(), /^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('email forwarding selection', () => {
  const tickets = [ticket('a'), ticket('b', { duplicate: true }), ticket('c')];

  it('maps a forwarded ticket onto the picker row shape', () => {
    const mapped = toPickerTicket(ticket('a', { production_name: 'The Musical' }));
    assert.equal(mapped.gmailMessageId, 'a');
    assert.equal(mapped.production_name, 'The Musical');
    assert.equal(mapped.venue_name, 'Example Hall');
    assert.equal(mapped.confidence, 'high');
    assert.ok(!('duplicate' in mapped));
  });

  it('ticks everything new by default and never a duplicate', () => {
    assert.deepEqual(selectedIds(tickets, {}), ['a', 'c']);
    assert.equal(isSelected(tickets[1]!, { b: true }), false);
    assert.deepEqual(selectionCounts(tickets, {}), {
      total: 3,
      duplicates: 1,
      selectable: 2,
      selected: 2,
    });
  });

  it('leaves one that may be saved already unticked, but lets it be ticked', () => {
    const unsure = [ticket('a'), ticket('u', { duplicate: true, unsure: true })];
    assert.deepEqual(selectedIds(unsure, {}), ['a']);
    assert.deepEqual(selectedIds(unsure, setAllSelected(unsure, true)), ['a']);
    assert.deepEqual(selectedIds(unsure, toggleSelection(unsure, {}, 'u')), ['a', 'u']);
    const counts = selectionCounts(unsure, {});
    assert.deepEqual([counts.duplicates, counts.selectable, counts.selected], [0, 1, 1]);
    assert.equal(buildPickerFlow(unsure, {}, () => {}).isDuplicate(toPickerTicket(unsure[1]!)), false);
  });

  it('toggles one ticket, ignoring duplicates and unknown ids', () => {
    const off = toggleSelection(tickets, {}, 'a');
    assert.deepEqual(selectedIds(tickets, off), ['c']);
    assert.deepEqual(selectedIds(tickets, toggleSelection(tickets, off, 'a')), ['a', 'c']);
    assert.equal(toggleSelection(tickets, off, 'b'), off);
    assert.equal(toggleSelection(tickets, off, 'nope'), off);
  });

  it('selects and deselects everything selectable', () => {
    const none = setAllSelected(tickets, false);
    assert.deepEqual(selectedIds(tickets, none), []);
    assert.equal(selectionCounts(tickets, none).selected, 0);
    assert.deepEqual(selectedIds(tickets, setAllSelected(tickets, true)), ['a', 'c']);
  });

  it('starts a ticket that arrives later as ticked', () => {
    const overrides = toggleSelection(tickets, {}, 'a');
    assert.deepEqual(selectedIds([...tickets, ticket('d')], overrides), ['c', 'd']);
  });

  it('builds the picker flow and reports changes through the callback', () => {
    const changes: Array<Record<string, boolean>> = [];
    const flow = buildPickerFlow(tickets, {}, (next) => changes.push({ ...next }));
    assert.deepEqual(flow.tickets.map((t) => t.gmailMessageId), ['a', 'b', 'c']);
    assert.deepEqual([...flow.selected], ['a', 'c']);
    assert.equal(flow.counts.selected, 2);
    assert.equal(flow.truncated, false);
    assert.equal(flow.ticketKey(flow.tickets[0]!), 'a');
    assert.equal(flow.isDuplicate(flow.tickets[1]!), true);
    assert.equal(flow.isDuplicate(flow.tickets[0]!), false);

    flow.toggle('a');
    flow.deselectAll();
    flow.selectAll();
    assert.deepEqual(changes, [{ a: false }, { a: false, c: false }, { a: true, c: true }]);
  });
});

describe('a ticket whose email had no date', () => {
  const tickets = [ticket('a'), ticket('b', { date: null })];

  it('starts unticked, and is never imported', () => {
    assert.deepEqual(selectedIds(tickets, {}), ['a']);
    assert.deepEqual(selectedIds(tickets, { b: true }), ['a', 'b']);
    assert.deepEqual(importableIds(tickets, { b: true }), ['a']);
  });
});
