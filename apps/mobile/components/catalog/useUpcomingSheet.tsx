/**
 * The action sheet behind an upcoming row's More button and long-press on
 * the venue and artist pages. The detail view calls this at its root and
 * renders `sheet` outside the one- and two-column branches, so an open
 * sheet survives the 840pt layout switch (an iPad rotating) instead of
 * remounting with the row that opened it.
 */

import React from 'react';
import { useRouter } from 'expo-router';
import { UpcomingAnnouncementActionSheet } from '../UpcomingAnnouncementActionSheet';

export interface UpcomingSheetItem {
  id: string;
  kind: string;
  showDate: string;
  headliner: string;
  productionName?: string | null;
  ticketUrl?: string | null;
}

export function useUpcomingSheet<T extends UpcomingSheetItem>({
  onToggleWatch,
  canWatch,
  venueHint,
}: {
  onToggleWatch: (announcementId: string, isWatching: boolean) => unknown;
  canWatch: (item: T) => boolean;
  /** The venue name the add form is prefilled with. */
  venueHint: (item: T) => string | null | undefined;
}): { openSheet: (item: T) => void; sheet: React.ReactNode } {
  const router = useRouter();
  const [sheetItem, setSheetItem] = React.useState<T | null>(null);
  const closeSheet = React.useCallback(() => setSheetItem(null), []);

  const sheet = (
    <UpcomingAnnouncementActionSheet
      open={sheetItem !== null}
      onClose={closeSheet}
      canWatch={sheetItem ? canWatch(sheetItem) : false}
      // The server already filters out announcements the user is
      // watching, so a row here is never in a "currently watching" state.
      isWatching={false}
      ticketUrl={sheetItem?.ticketUrl ?? null}
      onToggleWatch={() => {
        if (!sheetItem) return;
        void onToggleWatch(sheetItem.id, false);
      }}
      onMarkTicketed={() => {
        if (!sheetItem) return;
        router.push({
          pathname: '/add/form',
          params: {
            kindHint: sheetItem.kind,
            headliner: sheetItem.productionName ?? sheetItem.headliner,
            venueHint: venueHint(sheetItem) ?? undefined,
            dateHint: sheetItem.showDate,
          },
        });
      }}
    />
  );

  return { openSheet: setSheetItem, sheet };
}
