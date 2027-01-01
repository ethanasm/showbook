/**
 * DiscoverRow — one announcement in the Datebook Discover feed.
 *
 * Comfortable: a filled `surface` row (radius `md`) with a kind-tinted
 * DateTile, the title (links to the artist when there is one), "Venue, City"
 * (links to the venue) and a status line ("On sale with Eliana Glass",
 * "On sale 4 dates to Dec 15"). Then Watch, the only inline button, and the
 * More button. Compact (Density): no fill, a hairline rule, two text lines,
 * 36pt buttons.
 *
 * The row's action sheet opens three ways, all the same sheet: a tap on the
 * row (as before), a long-press, and More. Sold-out and cancelled rows keep
 * the diagonal stripe treatment, with an opaque plate behind each text run
 * so the text stays legible.
 */

import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type TextStyle,
} from 'react-native';
import Svg, { Line } from 'react-native-svg';
import { useRouter } from 'expo-router';
import { announcementDayKey } from '@/lib/discover/day-sections';
import { localToday } from '@/lib/discover/upcoming';
import { isNonWatchableKind } from '@showbook/shared';
import { useTheme, type Kind } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { rowLinkHandlers } from '@/lib/row-link';
import { hapticImpactMedium, hapticSelection } from '@/lib/haptics';
import type { SavedShow, WatchToggle } from '@/lib/discover-watch';
import {
  isRunItem,
  rowStatusLine,
  type OnSaleStatus,
  type StatusTone,
} from '@/lib/discover/day-sections';
import {
  announcementSheetHeader,
  announcementStatusText,
  rowAccessibilityLabel,
} from '@/lib/sheet-headers';
import { DateTile } from '../design-system/DateTile';
import { MoreButton } from '../design-system/MoreButton';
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

function SoldOutStripes({
  color,
  width,
  height,
}: {
  color: string;
  width: number;
  height: number;
}): React.JSX.Element | null {
  if (width <= 0 || height <= 0) return null;
  const lines: React.ReactElement[] = [];
  for (let x = -height; x < width; x += 6) {
    lines.push(
      <Line
        key={x}
        x1={x}
        y1={0}
        x2={x + height}
        y2={height}
        stroke={color}
        strokeWidth={1.5}
        opacity={0.7}
      />,
    );
  }
  return (
    <Svg width={width} height={height} pointerEvents="none" style={StyleSheet.absoluteFill}>
      {lines}
    </Svg>
  );
}

// Memoized: the feed renders up to 50 of these and the screen re-renders on
// every ingest-poll tick and watched-set change; only the toggled row's
// `isWatching` changes.
export const DiscoverRow = React.memo(function DiscoverRow({
  item,
  isWatching,
  savedShow,
  onToggleWatch,
  compact = false,
}: {
  item: DiscoverRowItem;
  isWatching: boolean;
  /** The user's own show, once it is past the watching stage. */
  savedShow?: SavedShow;
  onToggleWatch: WatchToggle;
  compact?: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [pickDateOpen, setPickDateOpen] = React.useState(false);
  const [size, setSize] = React.useState({ w: 0, h: 0 });

  const kind = item.kind as Kind;
  const title = item.productionName ?? item.headliner;
  const runMode = isRunItem(item);
  // Festivals are one experience over a date range; other multi-night runs
  // are separate performances and need a date pick before Mark as ticketed.
  const isDatePickingRun = runMode && item.kind !== 'festival';
  const performanceDates = item.performanceDates ?? [];
  const isCancelled = item.onSaleStatus === 'cancelled';
  const isStruck = isCancelled || item.onSaleStatus === 'sold_out';
  const canWatch = !savedShow && !isNonWatchableKind(item.kind);
  const openSavedShow = (): void => {
    if (savedShow) router.push(`/show/${savedShow.showId}`);
  };
  const status = rowStatusLine(item);
  // The company and the room it plays in, when the room has its own name.
  const room = item.listing?.room && item.listing.room !== item.venue.name ? item.listing.room : null;
  const venueLabel = [item.venue.name, room ?? item.venue.city]
    .filter((s) => s && s.trim() !== '')
    .join(room ? ' · ' : ', ');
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

  const onLayout = React.useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((prev) => (prev.w === width && prev.h === height ? prev : { w: width, h: height }));
  }, []);

  const plate: TextStyle | null = isStruck
    ? {
        backgroundColor: colors.surface,
        alignSelf: 'flex-start',
        borderRadius: RADII.xs,
        paddingHorizontal: 5,
        marginLeft: -5,
        overflow: 'hidden',
      }
    : null;

  const titleText = (
    <Text
      {...rowLinkHandlers(
        headlinerLinkId ? () => router.push(`/artists/${headlinerLinkId}`) : undefined,
        onRowLongPress,
      )}
      accessibilityRole={headlinerLinkId ? 'link' : undefined}
      accessibilityLabel={headlinerLinkId ? `Open ${title}` : undefined}
      style={[compact ? styles.titleCompact : styles.title, { color: colors.ink }, plate]}
      numberOfLines={1}
      ellipsizeMode="tail"
    >
      {title}
    </Text>
  );

  // A listed run's room and last night are what there is to choose by, so
  // they wrap on a phone instead of being cut off.
  const lines = item.listing && !compact ? 2 : 1;

  const venueText = venueLabel ? (
    <Text
      {...rowLinkHandlers(
        item.venue.id ? () => router.push(`/venues/${item.venue.id}`) : undefined,
        onRowLongPress,
      )}
      accessibilityRole={item.venue.id ? 'link' : undefined}
      accessibilityLabel={item.venue.id ? `Open ${item.venue.name}` : undefined}
      style={[compact ? styles.venueCompact : styles.venue, { color: colors.muted }, plate]}
      numberOfLines={lines}
      ellipsizeMode="tail"
    >
      {venueLabel}
    </Text>
  ) : null;

  const textColumn = (
    <View
      style={styles.text}
      testID={runMode ? `discover-row-run-${item.id}` : undefined}
    >
      {titleText}
      {venueText}
      {!compact ? (
        <Text style={[styles.status, { color: colors.muted }, plate]} numberOfLines={lines}>
          <Text style={[styles.statusWord, { color: toneColor[status.tone] }]}>
            {status.status}
          </Text>
          {status.detail ? ` ${status.detail}` : ''}
          {item.isNew ? (
            <Text style={{ color: colors.accentStrong }}>{' · New'}</Text>
          ) : null}
          {item.onSaleSoon ? (
            <Text style={{ color: colors.accentStrong }}>{' · On sale soon'}</Text>
          ) : null}
        </Text>
      ) : null}
    </View>
  );

  return (
    <>
      <Pressable
        onPress={onRowPress}
        onLongPress={onRowLongPress}
        delayLongPress={300}
        onLayout={isStruck ? onLayout : undefined}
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
        // The row hides Watch and More from VoiceOver; offer both as actions.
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
          compact ? styles.rowCompact : styles.rowComfortable,
          { backgroundColor: compact ? 'transparent' : colors.surface },
          compact && { borderBottomColor: colors.rule },
          pressed && { backgroundColor: colors.surfaceHover },
        ]}
      >
        {isStruck ? (
          <SoldOutStripes
            color={isCancelled ? colors.danger : colors.ruleStrong}
            width={size.w}
            height={size.h}
          />
        ) : null}

        <DateTile date={item.showDate} kind={kind} size="sm" />

        {textColumn}

        {canWatch ? (
          <WatchButton
            title={title}
            isWatching={isWatching}
            listed={Boolean(item.listing)}
            onToggle={toggleWatch}
            compact={compact}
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

        <MoreButton
          label={title}
          onPress={openSheet}
          size={compact ? 'compact' : 'md'}
          testID={`discover-row-more-${item.id}`}
        />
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
        onToggleWatch={toggleWatch}
        onMarkTicketed={() => {
          if (isDatePickingRun && performanceDates.length > 1) {
            setPickDateOpen(true);
            return;
          }
          navigateToAddForm(announcementDayKey(item, localToday()));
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
    overflow: 'hidden',
  },
  rowComfortable: {
    gap: 12,
    borderRadius: RADII.md,
    paddingVertical: 10,
    paddingLeft: 10,
    paddingRight: 2,
  },
  rowCompact: {
    gap: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  text: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  title: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
    lineHeight: 21,
  },
  titleCompact: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 19,
  },
  venue: {
    ...TYPE_RAMP.bodySmall,
  },
  venueCompact: {
    fontFamily: TYPE_RAMP.bodySmall.fontFamily,
    fontSize: 12,
    lineHeight: 16,
  },
  status: {
    fontFamily: TYPE_RAMP.bodySmall.fontFamily,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 1,
  },
  statusWord: {
    fontFamily: 'Figtree 700',
  },
});
