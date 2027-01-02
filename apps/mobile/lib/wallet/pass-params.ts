/**
 * A Wallet pass as route params: from the share handler to the review
 * (`/integrations/wallet`), and from there to the Add form (`/add/form`), which
 * reads the same names.
 */

import { InputMaxLength, isRealCalendarDate, type TicketDraftEdits } from '@showbook/shared';

import { paramString, type FormParams } from '../addShow';
import type { ParsedPass, PassKind } from './parse-pkpass';

/** What of a pass is sent to be matched and saved. */
export interface PassTicket {
  serialNumber: string;
  passTypeIdentifier: string;
  title: string;
  venueName: string;
  kind?: PassKind;
  date?: string;
  time?: string;
  seat?: string;
}

const KINDS: readonly string[] = ['concert', 'theatre', 'comedy', 'festival'] satisfies PassKind[];

/** Where a shared pass opens. Without a name or a place there is nothing to match, so those go to the form. */
export function passRoute(parsed: ParsedPass) {
  const params = {
    source: 'wallet',
    headliner: parsed.headliner ?? '',
    venueHint: parsed.venueName ?? '',
    dateHint: parsed.showDate ?? '',
    seatHint: parsed.seat ?? '',
    kindHint: parsed.kindHint ?? '',
    walletSerial: parsed.serialNumber,
    walletPassType: parsed.passTypeIdentifier,
    walletDate: parsed.showDate ?? '',
    walletTime: parsed.startTime ?? '',
  };
  const matchable = params.headliner && params.venueHint;
  return { pathname: matchable ? ('/integrations/wallet' as const) : ('/add/form' as const), params };
}

export function passFromParams(params: FormParams): PassTicket {
  const said = (name: string, max: number) => paramString(params[name]).trim().slice(0, max);
  const kind = said('kindHint', 20);
  const date = said('walletDate', 10);
  const time = said('walletTime', 5);
  const seat = said('seatHint', InputMaxLength.seat);
  return {
    serialNumber: said('walletSerial', 256),
    passTypeIdentifier: said('walletPassType', 256),
    title: said('headliner', InputMaxLength.performerName),
    venueName: said('venueHint', InputMaxLength.venueName),
    ...(KINDS.includes(kind) && { kind: kind as PassKind }),
    ...(isRealCalendarDate(date) && { date }),
    ...(/^([01]\d|2[0-3]):[0-5]\d$/.test(time) && { time }),
    ...(seat && { seat }),
  };
}

/** The Add form filled in from the pass, with what was corrected in the review. */
export function passFormParams(pass: PassTicket, edits: TicketDraftEdits = {}) {
  const date = edits.date ?? pass.date ?? '';
  return {
    source: 'wallet',
    headliner: pass.title,
    venueHint: pass.venueName,
    dateHint: date,
    seatHint: edits.seat ?? pass.seat ?? '',
    kindHint: pass.kind ?? 'concert',
    priceHint: edits.price ?? '',
    countHint: edits.ticketCount ? String(edits.ticketCount) : '',
    walletSerial: pass.serialNumber,
    walletPassType: pass.passTypeIdentifier,
    walletDate: date,
    walletTime: edits.time ?? pass.time ?? '',
  };
}
