/**
 * UpcomingRow — an upcoming-announcement row on the venue and artist
 * detail pages, Datebook style: kind-tinted date tile, title, a muted
 * second line, and the row's one icon button, the MoreButton.
 *
 * Tap, long-press and the MoreButton all open the same action sheet
 * (watch, mark ticketed, buy tickets). The Ticketmaster icon that used to
 * sit on the row lives in that sheet now. The title (venue page: the
 * headliner) or the venue name (artist page) can be a link.
 *
 * Watch sits inline before More, as on Discover's DiscoverRow, and the row
 * reads to VoiceOver the way DiscoverRow does: a button labelled with the
 * title, kind, date, place and status line, with More actions and Watch
 * as row actions.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import { useTheme, type Kind } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { rowLinkHandlers } from '@/lib/row-link';
import { hapticImpactMedium, hapticSelection } from '@/lib/haptics';
import { rowAccessibilityLabel } from '@/lib/sheet-headers';
import { DateTile } from '../design-system/DateTile';
import { MoreButton } from '../design-system/MoreButton';
import { WatchButton, watchAccessibilityAction } from '../discover/WatchButton';

export interface UpcomingRowLink {
  label: string;
  onPress: () => void;
  accessibilityLabel: string;
  testID: string;
}

const MORE_ACTION = { name: 'longpress', label: 'More actions' };

export function UpcomingRow({
  id,
  date,
  kind,
  title,
  titleLink,
  subtitle,
  venueLink,
  venueSuffix,
  testIDPrefix,
  onOpenSheet,
  place,
  status,
  watch,
  first,
}: {
  id: string;
  date: string;
  kind: Kind;
  title: string;
  /** Makes the title a link (venue page: open the headliner's artist page). */
  titleLink?: Omit<UpcomingRowLink, 'label'>;
  subtitle?: string;
  /** Artist page: the venue name as a link, then `venueSuffix` (", San Francisco"). */
  venueLink?: UpcomingRowLink | { label: string; onPress?: undefined };
  venueSuffix?: string;
  testIDPrefix: 'venue' | 'artist';
  onOpenSheet: () => void;
  /** Where the show is, for the row's screen-reader label. */
  place: { name: string | null | undefined; city?: string | null };
  /**
   * The announcement's status line ("On sale with Cindy", from
   * `announcementStatusText`), spoken after the place, as on DiscoverRow.
   */
  status?: string;
  /** The inline Watch button; omitted for kinds that can't be watched. */
  watch?: { isWatching: boolean; listed?: boolean; onToggle: () => void };
  /** First row in the list: no rule above it. */
  first: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;

  const claim = (e: GestureResponderEvent, go: () => void): void => {
    // Keep the row's onPress (the action sheet) from firing as well.
    e.stopPropagation();
    void hapticSelection();
    go();
  };

  const onLongPress = (): void => {
    void hapticImpactMedium();
    onOpenSheet();
  };

  return (
    <Pressable
      onPress={() => {
        void hapticSelection();
        onOpenSheet();
      }}
      onLongPress={onLongPress}
      delayLongPress={300}
      accessibilityRole="button"
      accessibilityLabel={rowAccessibilityLabel({
        title,
        kind,
        date,
        venueName: place.name,
        city: place.city,
        status,
      })}
      accessibilityHint="Opens actions"
      accessibilityActions={
        watch ? [MORE_ACTION, watchAccessibilityAction(watch.isWatching, Boolean(watch.listed))] : [MORE_ACTION]
      }
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'longpress') onOpenSheet();
        if (e.nativeEvent.actionName === 'watch') watch?.onToggle();
      }}
      testID={`${testIDPrefix}-upcoming-row-${id}`}
      style={({ pressed }) => [
        styles.row,
        !first && {
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.rule,
        },
        pressed && { backgroundColor: colors.surface },
      ]}
    >
      <DateTile date={date} kind={kind} size="sm" />
      <View style={styles.body}>
        <Text
          style={[styles.title, { color: colors.ink }]}
          numberOfLines={2}
          {...(titleLink
            ? {
                ...rowLinkHandlers((e: GestureResponderEvent) => claim(e, titleLink.onPress), onLongPress),
                accessibilityRole: 'link' as const,
                accessibilityLabel: titleLink.accessibilityLabel,
                testID: titleLink.testID,
              }
            : {})}
        >
          {title}
        </Text>
        {venueLink ? (
          <Text style={[styles.sub, { color: colors.muted }]} numberOfLines={1}>
            {venueLink.onPress ? (
              <Text
                {...rowLinkHandlers((e: GestureResponderEvent) => claim(e, venueLink.onPress!), onLongPress)}
                accessibilityRole="link"
                accessibilityLabel={(venueLink as UpcomingRowLink).accessibilityLabel}
                testID={(venueLink as UpcomingRowLink).testID}
                style={[styles.link, { color: colors.ink, textDecorationColor: colors.ruleStrong }]}
              >
                {venueLink.label}
              </Text>
            ) : (
              venueLink.label
            )}
            {venueSuffix ?? ''}
          </Text>
        ) : null}
        {subtitle ? (
          <Text style={[styles.sub, { color: colors.muted }]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {watch ? (
        <WatchButton
          title={title}
          isWatching={watch.isWatching}
          listed={watch.listed}
          onToggle={watch.onToggle}
          testID={`${testIDPrefix}-upcoming-watch-${id}`}
        />
      ) : null}
      <MoreButton
        label={title}
        onPress={onOpenSheet}
        testID={`${testIDPrefix}-upcoming-more-${id}`}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    minHeight: 64,
  },
  body: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 20,
  },
  sub: {
    ...TYPE_RAMP.bodySmall,
  },
  link: {
    textDecorationLine: 'underline',
  },
});
