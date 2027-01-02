/**
 * DiscoverRow — one announcement in the Discover feed: the act, the venue,
 * then how it is selling. The date is the heading above it. Watch is the only
 * button; a tap or a long-press anywhere else opens the action sheet, which
 * has the full details and the artist and venue links. A hairline rule
 * separates rows. Compact (Density): smaller text, 36pt buttons, and no
 * selling line except a production's, which has its dates.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { addFormDate } from '@/lib/discover/day-sections';
import { localToday } from '@/lib/discover/upcoming';
import { feedRowWords, isNonWatchableKind, isProduction, nextDay, runRangeWords, type FeedTone } from '@showbook/shared';
import { useTheme, type Kind } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { hapticImpactMedium, hapticSelection } from '@/lib/haptics';
import type { SavedShow, WatchToggle } from '@/lib/discover-watch';
import { isRunItem, rowDate, type OnSaleStatus } from '@/lib/discover/day-sections';
import {
  announcementSheetHeader,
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
  venue: { id: string | null; name: string; city: string | null; timeZone?: string | null };
  onSaleDate?: string | Date | null;
  onSaleStatus: OnSaleStatus;
  /** When it starts at the venue, "20:00", where the source says so. */
  startTime?: string;
  timeZone?: string | null;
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
  first = false,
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
  /** The first under its heading has no rule above it. */
  first?: boolean;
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
  const line = feedRowWords(item, localToday());
  // No day heading above it. A production's own words start with its dates, and
  // a run whose nights aren't known has them there too.
  const saysRange = runMode && line.rest === runRangeWords(item.runStartDate!, item.runEndDate!);
  const date = showDate && !isProduction(item) && !saysRange ? rowDate(item) : '';
  // The company and the room it plays in, when the room has its own name.
  const named = item.listing?.room ?? item.room;
  const room = named && named !== item.venue.name ? named : null;
  const place = [item.venue.name, room ?? (showCity ? item.venue.city : null)]
    .filter((s) => s && s.trim() !== '')
    .join(room ? ' · ' : ', ');
  const venueLabel = [date, place].filter(Boolean).join(' · ');
  // Theatre productions use productionName as the title and have no
  // meaningful performer to open.
  const headlinerLinkId =
    !item.productionName && item.headlinerPerformerId ? item.headlinerPerformerId : null;

  const toneColor: Record<FeedTone, string> = {
    positive: colors.positive,
    accent: colors.accentStrong,
    danger: colors.danger,
    neutral: colors.ink,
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
          date: nextDay(item, localToday()),
          datesInStatus: isProduction(item),
          venueName: item.venue.name,
          city: item.venue.city,
          status: [line.unsaid, line.lead, line.rest].filter(Boolean).join(', '),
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
          !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.rule },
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
          {!compact || isProduction(item) ? (
            <Text style={[styles.line, { color: colors.muted }]}>
              <Text style={[styles.status, { color: toneColor[line.tone] }]}>{line.lead}</Text>
              {` · ${line.rest}`}
            </Text>
          ) : item.onSaleStatus === 'sold_out' || isCancelled ? (
            <Text style={[styles.status, { color: toneColor[line.tone] }]}>{line.lead}</Text>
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
          timeZone: item.timeZone ?? item.venue.timeZone,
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
    paddingVertical: 9,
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
  },
  title: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
    lineHeight: 21,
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
