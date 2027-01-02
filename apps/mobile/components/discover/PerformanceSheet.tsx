/**
 * PerformanceSheet: which performance of a run to watch. Every one still to
 * come is a small tile under its month, in the venue's own time, so that a
 * long run fits on one screen. A matinee and that evening's show are two.
 * Closing it changes nothing. Opened again on a watched run it marks the choice,
 * changes it in place, or removes it.
 *
 * `usePerformanceWatch` is what the screens use: it puts the sheet in front
 * of the Watch toggle for productions whose performances we know and leaves
 * every other announcement's toggle as it was. It says what changed, with Undo.
 */

import React from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { formatClockTime, formatPerformanceDay, groupByMonth } from '@showbook/shared';
import { useCachedQuery } from '@/lib/cache';
import { localToday } from '@/lib/discover/upcoming';
import { performancesCacheKey, type WatchToggle } from '@/lib/discover-watch';
import { useFeedback } from '@/lib/feedback';
import { hapticSelection } from '@/lib/haptics';
import { Check } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { Sheet } from '../Sheet';

interface Target {
  id: string;
  title: string;
  isWatching: boolean;
}

interface Performances {
  performances: { id: string; localDate: string; localTime: string | null; room: string | null }[];
  chosenId: string | null;
  savedDate: string | null;
}

export function usePerformanceWatch(onToggleWatch: WatchToggle): {
  toggle: (item: { id: string; title: string; listing?: unknown }, isWatching: boolean) => void;
  sheet: React.ReactNode;
} {
  // Kept after closing, so the sheet has its rows while it slides away.
  const [target, setTarget] = React.useState<Target | null>(null);
  const [open, setOpen] = React.useState(false);
  const { showToast } = useFeedback();

  /** Makes the change and, once the server has it, offers the way back. */
  const change = async (
    { id, title, isWatching }: Target,
    pick: { performanceId: string | null } | undefined,
    undo: (() => unknown) | null,
  ): Promise<void> => {
    const result = await onToggleWatch(id, isWatching, pick);
    if (!result) return;
    const text = isWatching && !pick ? `Stopped watching ${title}` : `Watching ${title}`;
    showToast({
      kind: 'info',
      text,
      ...(undo &&
        result.restorable && { action: { label: 'Undo', onPress: () => void undo() } }),
    });
    AccessibilityInfo.announceForAccessibility(text);
  };

  return {
    toggle: ({ id, title, listing }, isWatching) => {
      if (!listing) {
        void change({ id, title, isWatching }, undefined, () => onToggleWatch(id, !isWatching));
        return;
      }
      setTarget({ id, title, isWatching });
      setOpen(true);
    },
    sheet: target ? (
      <PerformanceSheet
        target={target}
        open={open}
        onClose={() => setOpen(false)}
        onPick={(performanceId, before) =>
          void change(
            target,
            { performanceId },
            !target.isWatching
              ? () => onToggleWatch(target.id, true)
              : before && (() => onToggleWatch(target.id, true, before)),
          )
        }
        onRemove={(before) =>
          void change(target, undefined, before && (() => onToggleWatch(target.id, false, before)))
        }
      />
    ) : null,
  };
}

function PerformanceSheet({
  target,
  open,
  onClose,
  onPick,
  onRemove,
}: {
  target: Target;
  open: boolean;
  onClose: () => void;
  /** `before` is the choice it replaces, or null when that can't be chosen again. */
  onPick: (performanceId: string | null, before: { performanceId: string | null } | null) => void;
  onRemove: (before: { performanceId: string | null } | null) => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const utils = trpc.useUtils();
  const query = useCachedQuery<Performances>({
    queryKey: performancesCacheKey(target.id),
    queryFn: () => utils.client.discover.performances.query({ announcementId: target.id }),
    enabled: open,
    refetchOnMount: 'always',
  });
  const choices = query.data?.performances ?? [];
  const chosenId = target.isWatching ? query.data?.chosenId : undefined;
  const undecided = chosenId === null && query.data?.savedDate === null;
  // Saved for a night the venue no longer lists, which can't be chosen again.
  const before = typeof chosenId === 'string' || undecided ? { performanceId: chosenId ?? null } : null;
  const severalRooms = new Set(choices.map((c) => c.room)).size > 1;
  const thisYear = localToday().slice(0, 4);
  const months = groupByMonth(choices, thisYear);
  const { fontScale } = useWindowDimensions();

  const choose = (id: string | null): void => {
    void hapticSelection();
    onClose();
    // Sent even when it is the marked one: another choice may still be waiting
    // to sync, and the last tap has to win.
    onPick(id, before);
  };

  const look = (selected: boolean) => ({
    backgroundColor: selected ? colors.accent : colors.surfaceRaised,
    // In the dark the fill is almost the sheet's own.
    borderColor: selected ? colors.accent : colors.ruleStrong,
  });
  const ink = (selected: boolean): string => (selected ? colors.accentText : colors.ink);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      fit
      // First frame only; the sheet measures the real body.
      estimatedContentHeight={180 + months.length * 29 + Math.ceil(choices.length / 3) * 66}
      bodyStyle={styles.body}
      bodyTestID="performance-sheet-body"
    >
      <Text style={[styles.title, { color: colors.ink }]} accessibilityRole="header">
        {target.title}
      </Text>
      <Text style={[styles.hint, { color: colors.muted }]}>
        {target.isWatching ? 'Change the performance you’re watching.' : 'Which performance?'} Times are the venue’s.
      </Text>
      {!query.data ? (
        <Text style={[styles.hint, { color: query.isError ? colors.danger : colors.muted }]}>
          {query.isError
            ? 'Couldn’t load the performances. Try again later, or watch without one.'
            : 'Loading performances…'}
        </Text>
      ) : null}
      {months.map((month) => (
        <View key={month.key} style={styles.month}>
          <Text style={[styles.monthName, { color: colors.ink }]} accessibilityRole="header">
            {month.label}
          </Text>
          <View style={styles.grid}>
            {month.performances.map((c) => {
              const selected = c.id === chosenId;
              const room = severalRooms ? c.room : null;
              const time = formatClockTime(c.localTime) || 'No time yet';
              return (
                <Pressable
                  key={c.id}
                  onPress={() => choose(c.id)}
                  accessibilityRole="radio"
                  accessibilityLabel={[formatPerformanceDay(c.localDate, thisYear), time, room].filter(Boolean).join(', ')}
                  aria-checked={selected}
                  testID={`performance-${c.localDate}-${c.localTime ?? 'day'}`}
                  style={({ pressed }) => [
                    styles.tile,
                    { width: fontScale > 1.3 ? '48.5%' : '31%' },
                    look(selected),
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <View style={styles.dayLine}>
                    <Text style={[styles.day, { color: ink(selected) }]}>{c.day}</Text>
                    {selected ? <Check size={16} color={ink(selected)} strokeWidth={2.5} /> : null}
                  </View>
                  <Text style={[styles.time, { color: ink(selected) }]}>{time}</Text>
                  {room ? <Text style={[styles.room, { color: ink(selected) }]}>{room}</Text> : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
      <View style={styles.foot}>
        <Pressable
          onPress={() => choose(null)}
          accessibilityRole="radio"
          aria-checked={undecided}
          testID="performance-undecided"
          style={({ pressed }) => [styles.pill, look(undecided), pressed && { opacity: 0.7 }]}
        >
          {undecided ? <Check size={16} color={ink(undecided)} strokeWidth={2.5} /> : null}
          <Text style={[styles.day, { color: ink(undecided) }]}>
            {undecided ? 'Watching without a date' : 'Watch without a date'}
          </Text>
        </Pressable>
        {target.isWatching ? (
          <Pressable
            onPress={() => {
              void hapticSelection();
              onClose();
              onRemove(before);
            }}
            accessibilityRole="button"
            testID="performance-remove"
            style={({ pressed }) => [styles.pill, look(false), pressed && { opacity: 0.7 }]}
          >
            <Text style={[styles.day, { color: colors.danger }]}>Stop watching</Text>
          </Pressable>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 8,
    gap: 16,
  },
  title: {
    fontFamily: 'Figtree 700',
    fontSize: 20,
    lineHeight: 26,
  },
  hint: {
    ...TYPE_RAMP.bodySmall,
    marginTop: -10,
  },
  month: {
    gap: 8,
  },
  monthName: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
    lineHeight: 21,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tile: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderWidth: 1,
    borderRadius: RADII.md,
  },
  dayLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  day: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
    lineHeight: 21,
    flexShrink: 1,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  time: {
    fontFamily: 'Figtree 400',
    fontSize: 16,
    lineHeight: 21,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  room: {
    ...TYPE_RAMP.bodySmall,
    textAlign: 'center',
  },
  foot: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 48,
    paddingVertical: 8,
    paddingHorizontal: 18,
    borderWidth: 1,
    borderRadius: RADII.pill,
  },
});
