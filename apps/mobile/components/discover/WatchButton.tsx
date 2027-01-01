/**
 * WatchButton — the one inline action on an announcement row (Discover's
 * DiscoverRow, the venue and artist pages' UpcomingRow): a filled pill disc
 * that saves the announcement to the watchlist, or shows it is saved.
 *
 * The row around it is a single accessible element, which hides this
 * button from VoiceOver, so rows also offer the toggle as an accessibility
 * action; `watchAccessibilityAction` builds that entry.
 */

import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { BookmarkCheck, BookmarkPlus, Check, Ticket } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';
import { SHOW_STATE_ACTIONS, SHOW_STATE_LABELS } from '@showbook/shared';

const WATCH_SIZE = 44;
const WATCH_COMPACT_SIZE = 36;

/**
 * What Save does next. For a run whose performances we know (`listed`) it
 * opens the list of them, where the choice can be changed or removed.
 */
export function watchActionLabel(isWatching: boolean, listed: boolean): string {
  if (!isWatching) return SHOW_STATE_ACTIONS.watching;
  return listed ? 'Change saved performance' : 'Remove from Saved';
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
  testID,
}: {
  /** The row's title, for the button's label ("Save Wet Leg"). */
  title: string;
  isWatching: boolean;
  /** Save asks which performance first. */
  listed?: boolean;
  onToggle: () => void;
  /** Density compact: 36pt plus 4pt hit slop instead of 44pt. */
  compact?: boolean;
  testID?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const size = compact ? WATCH_COMPACT_SIZE : WATCH_SIZE;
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
          ? `Save ${title}`
          : listed
            ? `Change saved performance of ${title}`
            : `Remove ${title} from Saved`
      }
      accessibilityState={{ selected: isWatching }}
      testID={testID}
      style={({ pressed }) => [
        styles.watch,
        { width: size, height: size },
        { backgroundColor: isWatching ? colors.accent : colors.ink },
        pressed && { opacity: 0.8 },
      ]}
    >
      {isWatching ? (
        <BookmarkCheck size={20} color={colors.accentText} strokeWidth={2} />
      ) : (
        <BookmarkPlus size={20} color={colors.bg} strokeWidth={2} />
      )}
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
});
