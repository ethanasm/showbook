/**
 * The action sheet behind an upcoming row's More button and long-press on
 * the venue and artist pages. The detail view calls this at its root and
 * renders `sheet` outside the one- and two-column branches, so an open
 * sheet survives the 840pt layout switch (an iPad rotating) instead of
 * remounting with the row that opened it.
 */

import React from 'react';
import { useRouter } from 'expo-router';
import type { Kind } from '@/lib/theme';
import { announcementSheetHeader } from '@/lib/sheet-headers';
import { canWatchAnnouncement } from '@/lib/discover/watch-eligibility';
import { UpcomingAnnouncementActionSheet } from '../UpcomingAnnouncementActionSheet';
import { announcementDayKey } from '@/lib/discover/day-sections';
import { localToday } from '@/lib/discover/upcoming';
import type { WatchToggle } from '@/lib/discover-watch';
import { usePerformanceWatch } from '../discover/PerformanceSheet';

export interface UpcomingSheetItem {
  id: string;
  kind: string;
  showDate: string;
  headliner: string;
  productionName?: string | null;
  ticketUrl?: string | null;
  runStartDate?: string | null;
  runEndDate?: string | null;
  performanceDates?: string[] | null;
  listing?: { performances: number; room: string | null };
  onSaleStatus?: string | null;
  onSaleDate?: string | Date | null;
  /** A live artist-page row that was never stored, so it can't be watched. */
  ephemeral?: boolean | null;
}

export function useUpcomingSheet<T extends UpcomingSheetItem>({
  onToggleWatch,
  isWatching,
  venueOf,
}: {
  onToggleWatch: WatchToggle;
  /** Whether the user watches it; offline, a queued watch only shows here. */
  isWatching: (item: T) => boolean;
  /** The row's venue: names it in the sheet header and prefills the add form. */
  venueOf: (item: T) => { name: string | null | undefined; city?: string | null };
}): {
  openSheet: (item: T) => void;
  /** What the row's own Watch button does. */
  toggleWatch: (item: T) => void;
  sheet: React.ReactNode;
  /** The Watch rule for this page's rows: the inline button uses it too. */
  canWatch: (item: T) => boolean;
} {
  const router = useRouter();
  const performanceWatch = usePerformanceWatch(onToggleWatch);
  const toggleWatch = (item: T): void =>
    performanceWatch.toggle(
      { id: item.id, title: item.productionName ?? item.headliner, listing: item.listing },
      isWatching(item),
    );
  // The item outlives `open`, so the sheet keeps its header and rows while
  // it animates out instead of collapsing to an empty menu.
  const [sheetItem, setSheetItem] = React.useState<T | null>(null);
  const [open, setOpen] = React.useState(false);
  const openSheet = React.useCallback((item: T) => {
    setSheetItem(item);
    setOpen(true);
  }, []);
  const closeSheet = React.useCallback(() => setOpen(false), []);
  const venue = sheetItem ? venueOf(sheetItem) : null;

  const sheet = (
    <>
    {performanceWatch.sheet}
    <UpcomingAnnouncementActionSheet
      open={open}
      onClose={closeSheet}
      canWatch={sheetItem ? canWatchAnnouncement(sheetItem) : false}
      listed={Boolean(sheetItem?.listing)}
      isWatching={sheetItem ? isWatching(sheetItem) : false}
      ticketUrl={sheetItem?.ticketUrl ?? null}
      header={
        sheetItem
          ? announcementSheetHeader({
              ...sheetItem,
              title: sheetItem.productionName ?? sheetItem.headliner,
              kind: sheetItem.kind as Kind,
              venueName: venue?.name,
              city: venue?.city,
            })
          : null
      }
      onToggleWatch={() => {
        if (sheetItem) toggleWatch(sheetItem);
      }}
      onMarkTicketed={() => {
        if (!sheetItem) return;
        router.push({
          pathname: '/add/form',
          params: {
            kindHint: sheetItem.kind,
            headliner: sheetItem.productionName ?? sheetItem.headliner,
            venueHint: venue?.name ?? undefined,
            dateHint: announcementDayKey(sheetItem, localToday()),
          },
        });
      }}
    />
    </>
  );

  return { openSheet, toggleWatch, sheet, canWatch: canWatchAnnouncement };
}
