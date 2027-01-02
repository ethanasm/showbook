/**
 * WatchButton — the one inline action on an announcement row (Discover's
 * DiscoverRow, the venue and artist pages' UpcomingRow): Watch,
 * outlined with its label on Discover and an icon disc elsewhere, filled once
 * the show is watched.
 *
 * The row around it is a single accessible element, which hides this
 * button from VoiceOver, so rows also offer the toggle as an accessibility
 * action; `watchAccessibilityAction` builds that entry.
 */

import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { Check, Eye, Ticket } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';
import { SHOW_STATE_ACTIONS, SHOW_STATE_LABELS } from '@showbook/shared';

const WATCH_SIZE = 44;
const WATCH_COMPACT_SIZE = 36;

/**
 * What Watch does next. For a run whose performances we know (`listed`) it
 * opens the list of them, where the choice can be changed or removed.
 */
export function watchActionLabel(isWatching: boolean, listed: boolean): string {
  if (!isWatching) return SHOW_STATE_ACTIONS.watching;
  return listed ? 'Change performance' : 'Stop watching';
}

/** The row accessibility action that mirrors the button. */
export function watchAccessibilityAction(isWatching: boolean, listed: boolean): { name: string; label: string } {
  return { name: 'watch', label: watchActionLabel(isWatching, listed) };
}

export function WatchButton({
  title,
  isWatching,
  listed = false,
  onToggle,
  compact = false,
  labelled = false,
  testID,
}: {
  /** The row's title, for the button's label ("Watch Wet Leg"). */
  title: string;
  isWatching: boolean;
  /** Watch asks which performance first. */
  listed?: boolean;
  onToggle: () => void;
  /** Density compact: 36pt plus 4pt hit slop instead of 44pt. */
  compact?: boolean;
  /** Discover: the word beside the icon, outlined until it is watched. */
  labelled?: boolean;
  testID?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const size = compact ? WATCH_COMPACT_SIZE : WATCH_SIZE;
  const ink = isWatching ? colors.accentText : labelled ? colors.ink : colors.bg;
  const Icon = isWatching ? Check : Eye;
  return (
    <Pressable
      onPress={(e) => {
        // Keep the row's onPress (the action sheet) from firing as well.
        e?.stopPropagation?.();
        e?.preventDefault?.();
        void hapticSelection();
        onToggle();
      }}
      hitSlop={compact ? 4 : undefined}
      accessibilityRole="button"
      accessibilityLabel={
        !isWatching
          ? `Watch ${title}`
          : listed
            ? `Change performance of ${title}`
            : `Stop watching ${title}`
      }
      accessibilityState={{ selected: isWatching }}
      testID={testID}
      style={({ pressed }) => [
        styles.watch,
        labelled
          ? [
              styles.labelled,
              {
                minHeight: size,
                backgroundColor: isWatching ? colors.accent : 'transparent',
                borderColor: isWatching ? colors.accent : colors.controlLine,
              },
            ]
          : { width: size, height: size, backgroundColor: isWatching ? colors.accent : colors.ink },
        pressed && { opacity: 0.8 },
      ]}
    >
      <Icon size={labelled ? 18 : 20} color={ink} strokeWidth={2} />
      {labelled ? (
        <Text style={[styles.label, { color: ink }]} numberOfLines={1}>
          {isWatching ? SHOW_STATE_LABELS.watching : SHOW_STATE_ACTIONS.watching}
        </Text>
      ) : null}
    </Pressable>
  );
}

/**
 * Takes the Watch button's place once the user has tickets (or has been):
 * it opens their show. There is no watch left to stop.
 */
export function SavedShowButton({
  title,
  state,
  onPress,
  compact = false,
  testID,
}: {
  title: string;
  state: 'ticketed' | 'past';
  onPress: () => void;
  compact?: boolean;
  testID?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const size = compact ? WATCH_COMPACT_SIZE : WATCH_SIZE;
  const Icon = state === 'ticketed' ? Ticket : Check;
  return (
    <Pressable
      onPress={(e) => {
        e?.stopPropagation?.();
        e?.preventDefault?.();
        void hapticSelection();
        onPress();
      }}
      hitSlop={compact ? 4 : undefined}
      accessibilityRole="button"
      accessibilityLabel={
        `${SHOW_STATE_LABELS[state]}. Open ${title}`
      }
      testID={testID}
      style={({ pressed }) => [
        styles.watch,
        { width: size, height: size, backgroundColor: colors.accent },
        pressed && { opacity: 0.8 },
      ]}
    >
      <Icon size={20} color={colors.accentText} strokeWidth={2} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  watch: {
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  // One width for both words, so nothing moves when it is pressed.
  labelled: {
    flexDirection: 'row',
    gap: 6,
    minWidth: 112,
    paddingHorizontal: 11,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  label: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
  },
});
