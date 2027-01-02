/**
 * HomeShowRow — a Datebook "stub" row on Home (Upcoming, Recently,
 * Wishlist).
 *
 * Comfortable: a filled `surface` row with the date on a kind-tinted tile,
 * cut from the row by a dashed perforation; the headliner and venue; for
 * shows still to come, the state ("Have tickets" in `positive`, "Watching" in
 * `muted`) over the days to go; and the More button.
 *
 * Compact (Density): no fill, a hairline `rule` under the row, a narrower
 * tile and the compact More button.
 *
 * Tapping the row opens the show; long-press and More open the same action
 * sheet. Because an accessible row hides its children from VoiceOver, the
 * sheet is also offered as a row accessibility action.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme, type Kind, type ShowState } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { dateTileParts } from '@/lib/date-tile';
import { rowAccessibilityLabel, showRowStatusText } from '@/lib/sheet-headers';
import { hapticImpactMedium } from '@/lib/haptics';
import { MoreButton } from '../design-system';
import { SHOW_STATE_LABELS } from '@showbook/shared';

export interface HomeShowRowShow {
  id: string;
  kind: Kind;
  state: ShowState;
  headliner: string;
  venue: string;
  city: string | null;
  /** YYYY-MM-DD, or null for a date to be announced. */
  date: string | null;
}

export interface HomeShowRowProps {
  show: HomeShowRowShow;
  /** "59 days", "Tomorrow"... for shows still to come; null hides it. */
  daysAway: string | null;
  compact?: boolean;
  onPress: () => void;
  onLongPress: () => void;
}

const ROW_A11Y_ACTIONS = [{ name: 'longpress', label: 'More actions' }];

export function HomeShowRow({
  show,
  daysAway,
  compact = false,
  onPress,
  onLongPress,
}: HomeShowRowProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const parts = dateTileParts(show.date);
  const where = show.city ? `${show.venue}, ${show.city}` : show.venue;
  const upcoming = show.state === 'ticketed' || show.state === 'watching';
  const stateLabel = SHOW_STATE_LABELS[show.state];

  return (
    <Pressable
      testID={`home-row-${show.id}`}
      onPress={onPress}
      onLongPress={() => {
        void hapticImpactMedium();
        onLongPress();
      }}
      delayLongPress={300}
      // Same role and label shape as ShowCard, the show row everywhere else.
      accessibilityRole="button"
      accessibilityLabel={rowAccessibilityLabel({
        title: show.headliner,
        kind: show.kind,
        date: show.date,
        venueName: show.venue,
        city: show.city,
        status: showRowStatusText(
          show.state,
          upcoming ? { label: stateLabel, detail: daysAway } : null,
        ),
      })}
      accessibilityActions={ROW_A11Y_ACTIONS}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'longpress') onLongPress();
      }}
      style={({ pressed }) => [
        styles.row,
        compact
          ? [styles.compactRow, { borderBottomColor: colors.rule }]
          : [styles.card, { backgroundColor: colors.surface }],
        pressed && (compact ? styles.pressedCompact : { backgroundColor: colors.surfaceHover }),
      ]}
    >
      <View
        style={[
          styles.tile,
          compact ? styles.tileCompact : null,
          { backgroundColor: tokens.kindTint(show.kind) },
        ]}
      >
        <Text style={[styles.month, { color: tokens.kindInk(show.kind) }]}>{parts.top}</Text>
        <Text
          style={[compact ? styles.dayCompact : styles.day, { color: tokens.kindInk(show.kind) }]}
        >
          {parts.bottom}
        </Text>
        {/* Perforation. A one-sided dashed border doesn't render on iOS, so
            clip the right edge of a fully dashed box instead. */}
        {compact ? null : (
          <View style={styles.perforation} pointerEvents="none">
            <View style={[styles.perforationLine, { borderColor: colors.bg }]} />
          </View>
        )}
      </View>

      <View style={styles.text}>
        <Text
          style={[compact ? styles.headlinerCompact : styles.headliner, { color: colors.ink }]}
          numberOfLines={1}
        >
          {show.headliner}
        </Text>
        <Text
          style={[compact ? styles.venueCompact : styles.venue, { color: colors.muted }]}
          numberOfLines={1}
        >
          {where}
        </Text>
      </View>

      {upcoming ? (
        <View style={styles.status}>
          <Text
            style={[
              styles.state,
              { color: show.state === 'ticketed' ? colors.positive : colors.muted },
            ]}
            numberOfLines={1}
          >
            {stateLabel}
          </Text>
          {daysAway && !compact ? (
            <Text style={[styles.days, { color: colors.muted }]} numberOfLines={1}>
              {daysAway}
            </Text>
          ) : null}
        </View>
      ) : null}

      <MoreButton
        label={show.headliner}
        onPress={onLongPress}
        size={compact ? 'compact' : 'md'}
        style={styles.more}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    overflow: 'hidden',
  },
  card: {
    borderRadius: RADII.md,
    minHeight: 68,
  },
  compactRow: {
    minHeight: 52,
    paddingVertical: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pressedCompact: {
    opacity: 0.85,
  },
  tile: {
    width: 64,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  tileCompact: {
    width: 48,
    borderRadius: RADII.sm,
  },
  month: {
    fontFamily: 'Figtree 700',
    fontSize: 12,
    lineHeight: 15,
  },
  day: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: 24,
    lineHeight: 26,
    fontVariant: ['tabular-nums'],
  },
  dayCompact: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: 16,
    lineHeight: 19,
    fontVariant: ['tabular-nums'],
  },
  perforation: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    width: 2,
    overflow: 'hidden',
  },
  perforationLine: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    width: 8,
    borderWidth: 2,
    borderStyle: 'dashed',
  },
  text: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    paddingVertical: 10,
    paddingLeft: 14,
    paddingRight: 8,
    gap: 2,
  },
  headliner: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
    lineHeight: 21,
  },
  headlinerCompact: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
    lineHeight: 18,
  },
  venue: {
    fontFamily: TYPE_RAMP.bodySmall.fontFamily,
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  venueCompact: {
    fontFamily: 'Figtree 400',
    fontSize: 12,
    lineHeight: 15,
  },
  status: {
    justifyContent: 'center',
    alignItems: 'flex-end',
    flexShrink: 0,
    maxWidth: 96,
    gap: 2,
  },
  state: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  days: {
    fontFamily: TYPE_RAMP.bodySmall.fontFamily,
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
    fontVariant: ['tabular-nums'],
  },
  more: {
    alignSelf: 'center',
    marginHorizontal: 2,
  },
});
