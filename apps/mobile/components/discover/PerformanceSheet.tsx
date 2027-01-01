/**
 * PerformanceSheet: which performance of a run to save. Every one still to
 * come is its own row in the venue's own time, so a matinee and that
 * evening's show can't be mixed up. Closing it saves nothing. Opened again
 * on a saved run it marks the choice, changes it in place, or removes it.
 *
 * `usePerformanceWatch` is what the screens use: it puts the sheet in front
 * of the Watch toggle for productions whose performances we know and leaves
 * every other announcement's toggle as it was.
 */

import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { formatClockTime, formatPerformanceDay } from '@showbook/shared';
import { useCachedQuery } from '@/lib/cache';
import { localToday } from '@/lib/discover/upcoming';
import { performancesCacheKey, type WatchToggle } from '@/lib/discover-watch';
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

export function usePerformanceWatch(onToggleWatch: (...args: Parameters<WatchToggle>) => unknown): {
  toggle: (item: { id: string; title: string; listing?: unknown }, isWatching: boolean) => void;
  sheet: React.ReactNode;
} {
  // Kept after closing, so the sheet has its rows while it slides away.
  const [target, setTarget] = React.useState<Target | null>(null);
  const [open, setOpen] = React.useState(false);
  return {
    toggle: ({ id, title, listing }, isWatching) => {
      if (!listing) {
        void onToggleWatch(id, isWatching);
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
        onPick={(performanceId) => void onToggleWatch(target.id, target.isWatching, { performanceId })}
        onRemove={() => void onToggleWatch(target.id, true)}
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
  onPick: (performanceId: string | null) => void;
  onRemove: () => void;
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
  const severalRooms = new Set(choices.map((c) => c.room)).size > 1;
  const thisYear = localToday().slice(0, 4);

  const choose = (id: string | null): void => {
    void hapticSelection();
    onClose();
    // Sent even when it is the marked one: another choice may still be waiting
    // to sync, and the last tap has to win.
    onPick(id);
  };

  const row = (key: string, id: string | null, day: string, detail: string, testID: string) => {
    const selected = id === null ? undecided : id === chosenId;
    const ink = selected ? colors.accentText : colors.ink;
    return (
      <Pressable
        key={key}
        onPress={() => choose(id)}
        accessibilityRole="radio"
        accessibilityLabel={`${day}, ${detail}`}
        aria-checked={selected}
        testID={testID}
        style={({ pressed }) => [
          styles.row,
          { backgroundColor: selected ? colors.accent : colors.surfaceRaised },
          pressed && { opacity: 0.7 },
        ]}
      >
        <Text style={[styles.day, { color: ink }]}>{day}</Text>
        <Text style={[styles.detail, { color: ink }]}>{detail}</Text>
        {selected ? <Check size={20} color={ink} strokeWidth={2} /> : null}
      </Pressable>
    );
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      fit
      // First frame only; the sheet measures the real body.
      estimatedContentHeight={120 + (choices.length + 2) * 56}
      bodyStyle={styles.body}
      bodyTestID="performance-sheet-body"
    >
      <Text style={[styles.title, { color: colors.ink }]} accessibilityRole="header">
        {target.title}
      </Text>
      <Text style={[styles.hint, { color: colors.muted }]}>
        {target.isWatching ? 'Change the performance you saved.' : 'Which performance?'} Times are the venue’s.
      </Text>
      {!query.data ? (
        <Text style={[styles.hint, { color: query.isError ? colors.danger : colors.muted }]}>
          {query.isError
            ? 'Couldn’t load the performances. Try again later, or save without one.'
            : 'Loading performances…'}
        </Text>
      ) : null}
      {choices.map((c) =>
        row(
          c.id,
          c.id,
          formatPerformanceDay(c.localDate, thisYear),
          [formatClockTime(c.localTime) || 'Time not listed', severalRooms ? c.room : null].filter(Boolean).join(' · '),
          `performance-${c.localDate}-${c.localTime ?? 'day'}`,
        ),
      )}
      {row('undecided', null, 'Not sure yet', 'Save without a date', 'performance-undecided')}
      {target.isWatching ? (
        <Pressable
          onPress={() => {
            void hapticSelection();
            onClose();
            onRemove();
          }}
          accessibilityRole="button"
          testID="performance-remove"
          style={({ pressed }) => [styles.remove, pressed && { opacity: 0.7 }]}
        >
          <Text style={[styles.day, { color: colors.danger }]}>Remove from Saved</Text>
        </Pressable>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 8,
    gap: 8,
  },
  title: {
    fontFamily: 'Figtree 700',
    fontSize: 20,
    lineHeight: 26,
  },
  hint: {
    ...TYPE_RAMP.bodySmall,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignContent: 'center',
    columnGap: 12,
    minHeight: 48,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: RADII.md,
  },
  day: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
    lineHeight: 21,
    minWidth: 104,
    fontVariant: ['tabular-nums'],
  },
  detail: {
    fontFamily: 'Figtree 400',
    fontSize: 16,
    lineHeight: 21,
    flexGrow: 1,
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
  },
  remove: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
