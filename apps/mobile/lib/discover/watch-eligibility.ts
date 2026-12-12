/**
 * Whether an announcement can be watched from a row or its action sheet.
 *
 * Watching links a new show to the stored announcement, so two kinds of
 * row can't be watched: kinds Showbook doesn't model as shows (film,
 * unknown; the server rejects them too), and the artist page's live
 * Ticketmaster rows, flagged `ephemeral`, which were never stored and have
 * no announcement to link. The venue page's rows are always stored, so the
 * flag is simply absent there.
 */

import { isNonWatchableKind } from '@showbook/shared';

export function canWatchAnnouncement(item: {
  kind: string;
  ephemeral?: boolean | null;
}): boolean {
  return !item.ephemeral && !isNonWatchableKind(item.kind);
}
