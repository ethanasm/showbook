/**
 * When tickets for a watched show go on sale, and a reminder for it. Renders
 * `children` while the alert screens are off (`SHOW_ALERTS` on the server) or
 * when there is nothing to say. Website twin:
 * `apps/web/components/alerts/SaleCard.tsx`; the words are shared.
 */

import React from 'react';
import { AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { remindableSales, saleCard, saleCardStaysFor, WATCH_TITLE } from '@showbook/shared';

import { Button } from '../design-system';
import { AlertCard, AlertHeading, AlertLink, AlertNote, AlertSmall } from './AlertParts';
import { SaleReminderSheet } from './SaleReminderSheet';
import { ArrowUpRight, Bell, BellOff, CalendarSync, ChevronDown, ChevronUp, ClockAlert } from '@/lib/icons';
import { useFeedback } from '@/lib/feedback';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

const ICONS = { moved: CalendarSync, delayed: ClockAlert, silent: BellOff };

export function SaleCard({
  showId,
  lead,
  children = null,
}: {
  showId: string;
  /** How far off the show is, where the card has no sale date to lead with. */
  lead?: string;
  children?: React.ReactNode;
}): React.ReactNode {
  const { colors } = useTheme().tokens;
  const { showToast } = useFeedback();
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [all, setAll] = React.useState(false);
  const { data, refetch } = trpc.sales.forShow.useQuery(
    { showId },
    { refetchInterval: ({ state }) => saleCardStaysFor(state.data) },
  );
  React.useEffect(() => {
    const back = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refetch();
    });
    return () => back.remove();
  }, [refetch]);
  const card = data ? saleCard(data) : null;
  if (!data || !card) return children;
  const lines = lead && card.title === WATCH_TITLE ? [lead, ...card.lines] : card.lines;

  const remind = card.main === 'remind' || card.main === 'edit';
  const openOfficial = () => {
    Linking.openURL(data.officialUrl!).catch(() => {
      showToast({ kind: 'error', text: "Couldn't open the official page" });
    });
  };

  return (
    <AlertCard testID="sale-card">
      <AlertHeading>{card.title}</AlertHeading>
      {card.notes.map((note) => (
        <AlertNote
          key={note.kind}
          Icon={ICONS[note.kind]}
          title={note.title}
          text={note.text}
        />
      ))}
      {card.when ? <Text style={[styles.when, { color: colors.ink }]}>{card.when}</Text> : null}
      {lines.map((line, i) =>
        i === 0 ? (
          <Text key={line} style={[styles.line, { color: colors.muted }]}>
            {line}
          </Text>
        ) : (
          <AlertSmall key={line}>{line}</AlertSmall>
        ),
      )}
      {card.main ? (
        <Button
          label={card.mainLabel}
          size="lg"
          fullWidth
          leftIcon={
            remind ? (
              <Bell size={20} color={colors.accentText} strokeWidth={2} />
            ) : (
              <ArrowUpRight size={20} color={colors.accentText} strokeWidth={2} />
            )
          }
          onPress={remind ? () => setEditing(true) : openOfficial}
          testID={remind ? 'sale-remind' : 'sale-official'}
        />
      ) : null}
      {card.resale ? (
        <Button
          label="Check resale"
          variant="secondary"
          size="lg"
          fullWidth
          onPress={() => router.push(`/show/${showId}/resale`)}
          testID="sale-resale"
        />
      ) : null}
      {card.windows.length > 0 ? (
        <View>
          <Pressable
            onPress={() => setAll((open) => !open)}
            accessibilityRole="button"
            accessibilityState={{ expanded: all }}
            testID="sale-windows"
            style={({ pressed }) => [styles.more, pressed && styles.pressed]}
          >
            <Text style={[styles.moreText, { color: colors.ink }]}>All sale windows</Text>
            {all ? (
              <ChevronUp size={18} color={colors.ink} strokeWidth={2} />
            ) : (
              <ChevronDown size={18} color={colors.ink} strokeWidth={2} />
            )}
          </Pressable>
          {all
            ? card.windows.map((w) => (
                <View
                  key={w.id}
                  accessible
                  accessibilityLabel={`${w.label}: ${w.value}`}
                  style={[styles.row, { borderBottomColor: colors.ruleStrong }]}
                >
                  <AlertSmall>{w.label}</AlertSmall>
                  <Text style={[styles.value, { color: colors.ink }]}>{w.value}</Text>
                </View>
              ))
            : null}
          {all && card.windowsNote ? (
            <View style={styles.year}>
              <AlertSmall>{card.windowsNote}</AlertSmall>
            </View>
          ) : null}
        </View>
      ) : null}
      {remind && data.officialUrl ? (
        <AlertLink Icon={ArrowUpRight} label="Official event page" role="link" onPress={openOfficial} testID="sale-page" />
      ) : null}
      <SaleReminderSheet
        open={editing}
        onClose={() => setEditing(false)}
        showId={showId}
        sales={remindableSales(data.sales)}
        nextId={data.nextId}
        hasPhone={data.hasPhone}
      />
    </AlertCard>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  when: {
    fontFamily: 'Figtree 800',
    fontSize: 29,
    letterSpacing: -1.1,
    lineHeight: 35,
    fontVariant: ['tabular-nums'],
  },
  line: { fontFamily: 'Figtree 400', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 22 },
  more: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  moreText: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  value: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: 20,
    fontVariant: ['tabular-nums'],
  },
  year: { paddingTop: 10 },
});
