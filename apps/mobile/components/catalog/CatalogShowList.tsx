/**
 * "Your shows" on the venue and artist pages: ShowCard rows that open the
 * show on tap and the show's action sheet on long-press or the More
 * button (so the Ticketmaster jump moves into the sheet's "Get tickets"
 * row, as on the Shows tab). Every change made in a sheet refetches the page
 * itself, once it is saved (`invalidateAllShowsLists`). Refetching when the
 * sheet closes would bring back the old row while the save is on its way.
 *
 * The sheets' state lives in `useShowSheets`, which the detail view calls
 * at its root and renders outside its column branches, so an open sheet
 * survives the 840pt layout switch.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Link } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Music } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { LIST_ROW_GAP, RADII } from '@/lib/theme-utils';
import { useAuth } from '@/lib/auth';
import { trpc } from '@/lib/trpc';
import { showSheetHeader } from '@/lib/sheet-headers';
import { ShowCard, type ShowCardShow } from '../ShowCard';
import { ShowActionSheet } from '../ShowActionSheet';
import { MarkTicketedSheet } from '../MarkTicketedSheet';
import { EmptyState } from '../EmptyState';
import { RowSkeleton } from '../skeletons';

export function useShowSheets(
  /** The page's useCachedQuery key for its shows. */
  refetchKey: readonly unknown[],
): { openSheet: (show: ShowCardShow) => void; sheets: React.ReactNode } {
  const queryClient = useQueryClient();
  const [sheetFor, setSheetFor] = React.useState<ShowCardShow | null>(null);
  const [markTicketedFor, setMarkTicketedFor] = React.useState<string | null>(null);
  const refetch = React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: [...refetchKey] });
  }, [queryClient, refetchKey]);

  const sheets = (
    <>
      {sheetFor ? (
        <ShowActionSheet
          open
          onClose={() => setSheetFor(null)}
          showId={sheetFor.id}
          state={sheetFor.state}
          date={sheetFor.date}
          ticketUrl={sheetFor.ticketUrl}
          header={showSheetHeader({
            title: sheetFor.headliner,
            venueName: sheetFor.venue,
            date: sheetFor.date,
            kind: sheetFor.kind,
          })}
          onMarkTicketed={() => setMarkTicketedFor(sheetFor.id)}
          onDeleted={refetch}
        />
      ) : null}
      {markTicketedFor ? (
        <MarkTicketedSheet
          open
          onClose={() => {
            setMarkTicketedFor(null);
            refetch();
          }}
          showId={markTicketedFor}
        />
      ) : null}
    </>
  );
  return { openSheet: setSheetFor, sheets };
}

export function CatalogShowList({
  shows,
  loading,
  emptyTitle,
  emptySubtitle,
  onOpenSheet,
}: {
  shows: ShowCardShow[];
  loading: boolean;
  emptyTitle: string;
  emptySubtitle: string;
  /** Opens the show's action sheet (from `useShowSheets`). */
  onOpenSheet: (show: ShowCardShow) => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { token } = useAuth();
  // Row density follows the server-synced preferences.compactMode, same as
  // the Shows timeline.
  const compact =
    trpc.preferences.get.useQuery(undefined, { enabled: Boolean(token) }).data?.preferences
      ?.compactMode ?? false;

  if (loading && shows.length === 0) {
    return (
      <View style={styles.list}>
        <RowSkeleton />
        <RowSkeleton />
      </View>
    );
  }
  if (shows.length === 0) {
    return (
      <View style={[styles.emptyCard, { backgroundColor: colors.surface }]}>
        <EmptyState
          icon={<Music size={32} color={colors.faint} strokeWidth={1.5} />}
          title={emptyTitle}
          subtitle={emptySubtitle}
        />
      </View>
    );
  }
  return (
    <View style={styles.list}>
      {shows.map((s) => (
        <Link key={s.id} href={`/show/${s.id}`} asChild>
          <ShowCard show={s} compact={compact} onLongPress={() => onOpenSheet(s)} />
        </Link>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: LIST_ROW_GAP,
  },
  emptyCard: {
    borderRadius: RADII.lg,
    paddingVertical: 8,
  },
});
