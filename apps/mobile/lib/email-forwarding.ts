/**
 * Copy and selection logic for ticket import by email forwarding (the
 * `/integrations/email` screen, its Me row and the "tickets waiting"
 * banner). Kept in lib/ so it sits inside the mobile coverage gate; the
 * screen under app/ is layout only. Web twin:
 * `apps/web/components/preferences/EmailForwarding.tsx`. Keep the copy in
 * sync.
 */

import type { GmailTicket } from './gmail-import/types';

/** One forwarded ticket waiting for review, as `emailForwarding.pending` returns it. */
export interface ForwardedTicket extends Omit<GmailTicket, 'gmailMessageId'> {
  id: string;
  /** Adding it changes nothing, or `unsure`. */
  duplicate: boolean;
}

/** Shown as already added, and can't be ticked. An unsure one is the person's call. */
const isAdded = (ticket: ForwardedTicket): boolean => ticket.duplicate && !ticket.unsure;

export interface ForwardingConfirmation {
  id: string;
  code: string | null;
  url: string | null;
  requester: string | null;
}

export const GMAIL_FILTER_EXAMPLE =
  'from:(ticketmaster.com OR axs.com OR dice.fm OR seatgeek.com OR eventbrite.com)';

export const FORWARD_ONE_STEPS: readonly string[] = [
  'Forward a ticket confirmation to this address from any mail app.',
  'It shows up here within a minute or so, ready to add.',
];

export const GMAIL_AUTO_FORWARD_STEPS: readonly string[] = [
  'In Gmail on a computer, open Settings, then See all settings, then Forwarding and POP/IMAP. Choose Add a forwarding address and paste this address.',
  'Gmail emails a confirmation code to the address. It appears on this screen: type the code into Gmail, or open the link.',
  `Leave "Disable forwarding" selected so the rest of your mail stays put. Then, under Filters and blocked addresses, create a filter for your ticket senders, for example ${GMAIL_FILTER_EXAMPLE}, and tick "Forward it to" with this address.`,
];

export const GROQ_DISCLOSURE =
  'Turning this on gives you a private address. Mail you forward to it is sent to Groq, a third-party AI provider, to pull out ticket details, presale times and codes, and news from the venue. Showbook keeps what it finds, not the email.';

/**
 * The Ticket emails row on Me: its second line and the screen it opens. A
 * server with no inbound domain can't forward, so the row goes straight to
 * the Gmail scan, unless tickets from when it could are still waiting.
 */
export function ticketEmailsRow(
  online: boolean,
  status: { configured: boolean; address: string | null } | undefined,
  pendingCount: number,
): { detail: string; route: typeof FORWARDING_ROUTE | typeof GMAIL_SCAN_ROUTE } {
  const row = (detail: string) => ({ detail, route: FORWARDING_ROUTE }) as const;
  if (!online) return row('Available when online');
  if (!status) return row('Checking…');
  if (pendingCount > 0) return row(`${pendingCount} to review`);
  if (!status.configured) return { detail: 'Scan Gmail for tickets', route: GMAIL_SCAN_ROUTE };
  return row(status.address ? 'Forwarding is on' : 'Forwarding is off');
}

export function usageLine(receivedToday: number, dailyCap: number): string {
  return `${receivedToday} of ${dailyCap} emails used today`;
}

export function pendingHeading(count: number): string {
  return `${count} forwarded ticket${count === 1 ? '' : 's'} to review`;
}

export function bannerText(count: number): string {
  return count === 1
    ? '1 forwarded email is waiting for review'
    : `${count} forwarded emails are waiting for review`;
}

/**
 * Whether to raise the "tickets waiting" banner: only when the count went
 * up since the last time we announced it, so dismissing the banner sticks
 * until something new arrives. Never on the review screen itself, where the
 * tickets are already in front of the user.
 */
export function shouldAnnounce(
  count: number,
  lastAnnounced: number,
  onReviewScreen = false,
): boolean {
  return !onReviewScreen && count > 0 && count > lastAnnounced;
}

/** The route the banner's Review action opens. */
export const FORWARDING_ROUTE = '/integrations/email';
/** One forwarded ticket on a screen of its own. */
export const ticketRoute = (id: string) => `/integrations/ticket/${id}` as const;
/** One presale, venue message or change of plans. */
export const newsRoute = (id: string) => `/integrations/news/${id}` as const;
/** One that arrived and couldn't be read. */
export const unreadRoute = (id: string) => `/integrations/unread/${id}` as const;
/** Where the waiting tickets are already in front of the person. */
export const isReviewRoute = (path: string): boolean =>
  path === FORWARDING_ROUTE || [ticketRoute, newsRoute, unreadRoute].some((route) => path.startsWith(route('')));
/** The one-time inbox scan, the other way tickets come in by mail. */
export const GMAIL_SCAN_ROUTE = '/integrations/gmail';

/** What Gmail's forwarding-confirmation card asks the user to do. */
export function confirmationLine(confirmation: ForwardingConfirmation): string {
  const who = confirmation.requester ? `${confirmation.requester} asked to forward mail here. ` : '';
  const what = confirmation.code
    ? confirmation.url
      ? 'Enter this code in Gmail, or open the link.'
      : 'Enter this code in Gmail.'
    : 'Open the link to confirm.';
  return `${who}${what}`;
}

/** The shape `GmailImportPicker` rows read. */
export function toPickerTicket(ticket: ForwardedTicket): GmailTicket {
  return {
    gmailMessageId: ticket.id,
    headliner: ticket.headliner,
    production_name: ticket.production_name,
    venue_name: ticket.venue_name,
    venue_city: ticket.venue_city,
    venue_state: ticket.venue_state,
    date: ticket.date,
    seat: ticket.seat,
    price: ticket.price,
    ticket_count: ticket.ticket_count,
    kind_hint: ticket.kind_hint,
    confidence: ticket.confidence,
  };
}

/**
 * Ticked state is stored as differences from the default (every ticket the
 * user does not already have, and that came with a date), so a ticket that arrives while the list is
 * open starts ticked. Tickets already added cannot be ticked, matching the
 * Gmail picker. One that may be for a show already saved is ticked only by hand.
 */
export type SelectionOverrides = Readonly<Record<string, boolean>>;

export function isSelected(ticket: ForwardedTicket, overrides: SelectionOverrides): boolean {
  if (isAdded(ticket)) return false;
  return overrides[ticket.id] ?? (!ticket.unsure && Boolean(ticket.date));
}

export function selectedIds(
  tickets: readonly ForwardedTicket[],
  overrides: SelectionOverrides,
): string[] {
  return tickets.filter((t) => isSelected(t, overrides)).map((t) => t.id);
}

/** Ticked and dated: what Import adds. An undated one can only be dismissed. */
export function importableIds(
  tickets: readonly ForwardedTicket[],
  overrides: SelectionOverrides,
): string[] {
  return tickets.filter((t) => t.date && isSelected(t, overrides)).map((t) => t.id);
}

export function toggleSelection(
  tickets: readonly ForwardedTicket[],
  overrides: SelectionOverrides,
  id: string,
): SelectionOverrides {
  const ticket = tickets.find((t) => t.id === id);
  if (!ticket || isAdded(ticket)) return overrides;
  return { ...overrides, [id]: !isSelected(ticket, overrides) };
}

export function setAllSelected(
  tickets: readonly ForwardedTicket[],
  selected: boolean,
): SelectionOverrides {
  return Object.fromEntries(
    tickets.filter((t) => !isAdded(t)).map((t) => [t.id, selected && !t.unsure]),
  );
}

export function selectionCounts(
  tickets: readonly ForwardedTicket[],
  overrides: SelectionOverrides,
): { total: number; duplicates: number; selectable: number; selected: number } {
  const duplicates = tickets.filter(isAdded).length;
  return {
    total: tickets.length,
    duplicates,
    // What "Select all" ticks.
    selectable: tickets.filter((t) => !isAdded(t) && !t.unsure).length,
    selected: selectedIds(tickets, overrides).length,
  };
}

/** Toast after "Import N shows". Null when there is nothing worth saying. */
export function importToast(result: {
  imported: number;
  failed: number;
}): { kind: 'success' | 'info' | 'error'; text: string } | null {
  const shows = (n: number) => `${n} show${n === 1 ? '' : 's'}`;
  if (result.imported > 0) {
    return result.failed > 0
      ? { kind: 'info', text: `Imported ${result.imported} · ${result.failed} failed` }
      : { kind: 'success', text: `Imported ${shows(result.imported)}` };
  }
  return result.failed > 0
    ? { kind: 'error', text: `Couldn't add ${shows(result.failed)}` }
    : null;
}

/** The device's calendar day, for `clientToday`. */
export function localDay(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * The flow object `GmailImportPicker` renders from, built over the pending
 * list, so forwarded tickets get the same review list as a Gmail scan.
 */
export function buildPickerFlow(
  tickets: readonly ForwardedTicket[],
  overrides: SelectionOverrides,
  onChange: (next: SelectionOverrides) => void,
) {
  const duplicates = new Set(tickets.filter(isAdded).map((t) => t.id));
  return {
    tickets: tickets.map(toPickerTicket),
    selected: new Set(selectedIds(tickets, overrides)),
    counts: selectionCounts(tickets, overrides),
    ticketKey: (t: GmailTicket) => t.gmailMessageId,
    isDuplicate: (t: GmailTicket) => duplicates.has(t.gmailMessageId),
    toggle: (key: string) => onChange(toggleSelection(tickets, overrides, key)),
    selectAll: () => onChange(setAllSelected(tickets, true)),
    deselectAll: () => onChange(setAllSelected(tickets, false)),
    truncated: false,
    undatedSelectable: true,
  };
}
