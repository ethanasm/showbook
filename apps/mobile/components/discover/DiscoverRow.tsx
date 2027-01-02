/**
 * DiscoverRow — one announcement in the Discover feed: the act, the venue,
 * then how it is selling. The date is the heading above it. Watch is the only
 * button; a tap or a long-press anywhere else opens the action sheet, which
 * has the full details and the artist and venue links. A hairline rule
 * separates rows. Compact (Density): smaller text, no selling line, 36pt
 * buttons.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { addFormDate } from '@/lib/discover/day-sections';
import { localToday } from '@/lib/discover/upcoming';
import { isNonWatchableKind } from '@showbook/shared';
import { useTheme, type Kind } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { hapticImpactMedium, hapticSelection } from '@/lib/haptics';
import type { SavedShow, WatchToggle } from '@/lib/discover-watch';
import {
  isRunItem,
  rowDate,
  rowFactsLine,
  runRangeLabel,
  type OnSaleStatus,
  type StatusTone,
} from '@/lib/discover/day-sections';
import {
  announcementSheetHeader,
  announcementStatusText,
  rowAccessibilityLabel,
} from '@/lib/sheet-headers';
import { SavedShowButton, WatchButton, watchAccessibilityAction } from './WatchButton';
import { UpcomingAnnouncementActionSheet } from '../UpcomingAnnouncementActionSheet';
import { PickPerformanceDateSheet } from '../PickPerformanceDateSheet';
import { usePerformanceWatch } from './PerformanceSheet';

export interface DiscoverRowItem {
  id: string;
  showDate: string;
  runStartDate?: string | null;
  runEndDate?: string | null;
  performanceDates?: string[] | null;
  /** Only for a production read from the venue's own website. */
  listing?: { performances: number; room: string | null };
  /** The room of a run whose site doesn't name its performances. */
  room?: string | null;
  kind: string;
  headliner: string;
  productionName?: string | null;
  support?: string[] | null;
  headlinerPerformerId?: string | null;
  venue: { id: string | null; name: string; city: string | null };
  onSaleDate?: string | Date | null;
  onSaleStatus: OnSaleStatus;
  ticketUrl?: string | null;
  /** In today's daily digest. */
  isNew?: boolean;
  /** Digest rows only. */
  onSaleSoon?: boolean;
}

const MORE_ACTION = { name: 'longpress', label: 'More actions' };

// Memoized: the feed renders up to 50 of these and the screen re-renders on
// every ingest-poll tick and watched-set change; only the toggled row's
// `isWatching` changes.
export const DiscoverRow = React.memo(function DiscoverRow({
  item,
  isWatching,
  savedShow,
  onToggleWatch,
  compact = false,
  showCity = false,
  showDate = false,
}: {
  item: DiscoverRowItem;
  isWatching: boolean;
  /** The user's own show, once it is past the watching stage. */
  savedShow?: SavedShow;
  onToggleWatch: WatchToggle;
  compact?: boolean;
  /** Outside the user's regions: a room of the same name can be elsewhere. */
  showCity?: boolean;
  /** No day heading above it. */
  showDate?: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [pickDateOpen, setPickDateOpen] = React.useState(false);

  const kind = item.kind as Kind;
  const title = item.productionName ?? item.headliner;
  const runMode = isRunItem(item);
  // Festivals are one experience over a date range; other multi-night runs
  // are separate performances and need a date pick before Mark as ticketed.
  const isDatePickingRun = runMode && item.kind !== 'festival';
  const performanceDates = item.performanceDates ?? [];
  const isCancelled = item.onSaleStatus === 'cancelled';
  const canWatch = !savedShow && !isNonWatchableKind(item.kind);
  const openSavedShow = (): void => {
    if (savedShow) router.push(`/show/${savedShow.showId}`);
  };
  const line = rowFactsLine(item, localToday());
  // A run that doesn't say how many dates it has would look like one night.
  const range = runMode && !showDate && !item.listing && performanceDates.length === 0 ? ` · ${runRangeLabel(item)}` : '';
  // The company and the room it plays in, when the room has its own name.
  const named = item.listing?.room ?? item.room;
  const room = named && named !== item.venue.name ? named : null;
  const place = [item.venue.name, room ?? (showCity ? item.venue.city : null)]
    .filter((s) => s && s.trim() !== '')
    .join(room ? ' · ' : ', ');
  const venueLabel = [showDate ? rowDate(item) : '', place].filter(Boolean).join(' · ');
  // Theatre productions use productionName as the title and have no
  // meaningful performer to open.
  const headlinerLinkId =
    !item.productionName && item.headlinerPerformerId ? item.headlinerPerformerId : null;

  const toneColor: Record<StatusTone, string> = {
    positive: colors.positive,
    accent: colors.accentStrong,
    danger: colors.danger,
    muted: colors.muted,
  };

  const performanceWatch = usePerformanceWatch(onToggleWatch);
  const toggleWatch = (): void => performanceWatch.toggle({ id: item.id, title, listing: item.listing }, isWatching);

  const openSheet = React.useCallback(() => setSheetOpen(true), []);
  const onRowPress = (): void => {
    void hapticSelection();
    openSheet();
  };
  const onRowLongPress = (): void => {
    void hapticImpactMedium();
    openSheet();
  };

  const navigateToAddForm = (dateHint: string): void => {
    router.push({
      pathname: '/add/form',
      params: {
        kindHint: item.kind,
        headliner: title,
        venueHint: item.venue.name,
        dateHint,
      },
    });
  };

  return (
    <>
      <Pressable
        onPress={onRowPress}
        onLongPress={onRowLongPress}
        delayLongPress={300}
        accessibilityRole="button"
        accessibilityLabel={rowAccessibilityLabel({
          title,
          kind: item.kind,
          date: item.showDate,
          venueName: item.venue.name,
          city: item.venue.city,
          status: announcementStatusText(item),
        })}
        accessibilityHint="Opens actions"
        // The row hides Watch from VoiceOver; offer it as an action.
        accessibilityActions={
          canWatch
            ? [MORE_ACTION, watchAccessibilityAction(isWatching, Boolean(item.listing))]
            : savedShow
              ? [MORE_ACTION, { name: 'open-show', label: 'Open your show' }]
              : [MORE_ACTION]
        }
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'longpress') openSheet();
          if (e.nativeEvent.actionName === 'open-show') openSavedShow();
          if (e.nativeEvent.actionName === 'watch' && canWatch) {
            toggleWatch();
          }
        }}
        testID={`discover-row-${item.id}`}
        style={({ pressed }) => [
          styles.row,
          compact && styles.rowCompact,
          { borderBottomColor: colors.rule },
          pressed && { backgroundColor: colors.surface },
        ]}
      >
        <View style={styles.text} testID={runMode ? `discover-row-run-${item.id}` : undefined}>
          <Text
            style={[
              compact ? styles.titleCompact : styles.title,
              { color: colors.ink },
              isCancelled && styles.cancelled,
            ]}
          >
            {title}
            {item.isNew ? (
              <Text style={[styles.new, { color: colors.accentStrong }]}>{'  New'}</Text>
            ) : null}
          </Text>
          {venueLabel ? (
            <Text style={[styles.line, { color: colors.muted }]}>{venueLabel}</Text>
          ) : null}
          {!compact ? (
            <Text style={[styles.line, { color: colors.muted }]}>
              <Text style={[styles.status, { color: toneColor[line.tone] }]}>{line.status}</Text>
              {` · ${line.facts}${range}`}
            </Text>
          ) : item.onSaleStatus === 'sold_out' || isCancelled ? (
            <Text style={[styles.status, { color: toneColor[line.tone] }]}>{line.status}</Text>
          ) : null}
        </View>

        {canWatch ? (
          <WatchButton
            title={title}
            isWatching={isWatching}
            listed={Boolean(item.listing)}
            onToggle={toggleWatch}
            compact={compact}
            labelled
            testID={`discover-row-watch-${item.id}`}
          />
        ) : savedShow ? (
          <SavedShowButton
            title={title}
            state={savedShow.state}
            onPress={openSavedShow}
            compact={compact}
            testID={`discover-row-show-${item.id}`}
          />
        ) : null}

      </Pressable>
      <UpcomingAnnouncementActionSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        canWatch={canWatch}
        listed={Boolean(item.listing)}
        isWatching={isWatching}
        onOpenSavedShow={savedShow ? openSavedShow : undefined}
        ticketUrl={item.ticketUrl}
        header={announcementSheetHeader({
          ...item,
          title,
          kind,
          venueName: item.venue.name,
          city: item.venue.city,
        })}
        onOpenArtist={headlinerLinkId ? () => router.push(`/artists/${headlinerLinkId}`) : undefined}
        onOpenVenue={item.venue.id ? () => router.push(`/venues/${item.venue.id}`) : undefined}
        onToggleWatch={toggleWatch}
        onMarkTicketed={() => {
          if (isDatePickingRun && performanceDates.length > 1) {
            setPickDateOpen(true);
            return;
          }
          navigateToAddForm(addFormDate(item, localToday()));
        }}
      />
      {performanceWatch.sheet}
      {isDatePickingRun ? (
        <PickPerformanceDateSheet
          open={pickDateOpen}
          onClose={() => setPickDateOpen(false)}
          title={title}
          performanceDates={performanceDates}
          onPick={(date) => navigateToAddForm(date)}
        />
      ) : null}
    </>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowCompact: {
    paddingVertical: 7,
  },
  // Watch drops under the text once large type leaves it too little room.
  text: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 150,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontFamily: 'Figtree 700',
    fontSize: 18,
    lineHeight: 24,
  },
  titleCompact: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 20,
  },
  cancelled: {
    textDecorationLine: 'line-through',
  },
  new: {
    fontSize: 13,
  },
  line: {
    fontFamily: TYPE_RAMP.bodySmall.fontFamily,
    fontSize: 14,
    lineHeight: 20,
  },
  status: {
    fontFamily: 'Figtree 700',
  },
});
