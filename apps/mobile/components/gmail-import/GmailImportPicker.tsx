/**
 * GmailImportPicker (mobile) — list of scanned tickets with checkboxes
 * + duplicate badges. Mirrors the web review list in
 * `apps/web/components/shows-list/ShowsListView.tsx`.
 */

import React, { useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Check, Search, X } from '@/lib/icons';

import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import type { GmailImportFlow } from '@/lib/gmail-import/useGmailImport';
import { DailyLimitNotice } from '@/components/DailyLimitNotice';
import type { GmailTicket } from '@/lib/gmail-import/types';

/**
 * What the picker reads from an import flow. The Gmail scan's hook returns
 * a superset; forwarded tickets (`/integrations/email`) build one from the
 * pending list so both review lists are the same component.
 */
export type ImportPickerFlow = Pick<
  GmailImportFlow,
  | 'tickets'
  | 'selected'
  | 'counts'
  | 'ticketKey'
  | 'isDuplicate'
  | 'toggle'
  | 'selectAll'
  | 'deselectAll'
  | 'truncated'
> &
  // Only the Gmail scan can stop at the daily cost cap; forwarded tickets
  // were already extracted when they arrived.
  Partial<Pick<GmailImportFlow, 'dailyLimit'>> & {
    /** Rows with no date can still be ticked, to dismiss them. */
    undatedSelectable?: boolean;
    /** Opens one ticket on a screen of its own. */
    onReview?: (key: string) => void;
  };

interface GmailImportPickerProps {
  flow: ImportPickerFlow;
}

export function GmailImportPicker({ flow }: GmailImportPickerProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const [query, setQuery] = useState('');
  const trimmed = query.trim().toLowerCase();

  const filtered = useMemo(() => {
    if (!trimmed) return flow.tickets.map((t, i) => ({ t, i }));
    return flow.tickets
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => {
        const hay = [
          t.headliner,
          t.production_name,
          t.venue_name,
          t.venue_city,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(trimmed);
      });
  }, [flow.tickets, trimmed]);

  return (
    <View style={styles.container}>
      <View style={[styles.filterRow, { borderBottomColor: colors.rule }]}>
        <Search size={14} color={colors.muted} strokeWidth={2} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Filter tickets…"
          placeholderTextColor={colors.faint}
          autoCorrect={false}
          autoCapitalize="none"
          style={[styles.filterInput, { color: colors.ink, fontFamily: 'Figtree 400' }]}
        />
        {query ? (
          <Pressable
            onPress={() => setQuery('')}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Clear filter"
          >
            <X size={14} color={colors.muted} strokeWidth={2} />
          </Pressable>
        ) : null}
      </View>

      <View
        style={[
          styles.statsBar,
          { borderBottomColor: colors.rule, backgroundColor: colors.surfaceRaised },
        ]}
      >
        <View style={styles.statsInner}>
          <Stat value={flow.counts.selected} label="selected" emphasize />
          <Sep />
          <Stat value={flow.counts.selectable} label="new" />
          <Sep />
          <Stat value={flow.counts.duplicates} label="dupes" faint />
        </View>
        {flow.counts.selectable > 0 ? (
          <Pressable
            onPress={
              flow.counts.selected >= flow.counts.selectable
                ? flow.deselectAll
                : flow.selectAll
            }
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={
              flow.counts.selected >= flow.counts.selectable
                ? 'Deselect all'
                : 'Select all'
            }
          >
            <Text style={[styles.selectAll, { color: colors.muted, fontFamily: 'Figtree 400' }]}>
              {flow.counts.selected >= flow.counts.selectable
                ? 'Deselect all'
                : 'Select all'}
            </Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
        {flow.dailyLimit ? (
          <DailyLimitNotice
            compact
            limit={flow.dailyLimit}
            hint={
              flow.counts.total > 0
                ? 'The tickets found so far are listed below.'
                : undefined
            }
            style={styles.limitNotice}
          />
        ) : null}
        {flow.truncated ? (
          <Text style={[styles.truncated, { color: colors.muted, fontFamily: 'Figtree 400' }]}>
            Showing first 300 emails — narrow your inbox if you don&apos;t see a ticket.
          </Text>
        ) : null}
        {filtered.length === 0 && flow.dailyLimit && !trimmed ? null : filtered.length === 0 ? (
          <Text style={[styles.empty, { color: colors.muted, fontFamily: 'Figtree 400' }]}>
            {trimmed
              ? 'No tickets match your filter.'
              : 'No tickets found in your inbox.'}
          </Text>
        ) : (
          filtered.map(({ t, i }) => (
            <ImportRow
              key={flow.ticketKey(t, i)}
              ticket={t}
              index={i}
              flow={flow}
            />
          ))
        )}
      </ScrollView>
    </View>
  );
}

function ImportRow({
  ticket,
  index,
  flow,
}: {
  ticket: GmailTicket;
  index: number;
  flow: ImportPickerFlow;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const duplicate = flow.isDuplicate(ticket);
  const key = flow.ticketKey(ticket, index);
  const checked = flow.selected.has(key);
  const undated = !ticket.date;
  const disabled = duplicate || (undated && !flow.undatedSelectable);

  const subFragments: string[] = [];
  if (ticket.venue_name) subFragments.push(ticket.venue_name);
  if (ticket.venue_city) subFragments.push(ticket.venue_city);
  if (ticket.date) subFragments.push(ticket.date);
  if (ticket.seat) subFragments.push(ticket.seat);
  if (ticket.price) {
    subFragments.push(
      ticket.ticket_count && ticket.ticket_count > 1
        ? `$${ticket.price} · ${ticket.ticket_count} tix`
        : `$${ticket.price}`,
    );
  }

  const name = ticket.production_name ?? ticket.headliner;
  const row = (
    <Pressable
      onPress={() => flow.toggle(key)}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      accessibilityLabel={`${name}${
        undated
          ? flow.onReview
            ? ', no date in the email, review it to add one'
            : ', no date in the email, add this one by hand'
          : ''
      }`}
      style={({ pressed }) => [
        styles.row,
        flow.onReview ? styles.rowBeside : null,
        {
          borderBottomColor: colors.rule,
          opacity: duplicate ? 0.45 : pressed ? 0.7 : 1,
        },
      ]}
    >
      <Checkbox checked={checked} disabled={disabled} />
      <View style={styles.rowBody}>
        <View style={styles.titleRow}>
          <Text
            style={[styles.title, { color: colors.ink, fontFamily: 'Figtree 400' }]}
            numberOfLines={1}
          >
            {name}
          </Text>
          {duplicate ? (
            <Text
              style={[
                styles.dupBadge,
                {
                  color: colors.muted,
                  backgroundColor: colors.surfaceRaised,
                  fontFamily: 'Figtree 400',
                },
              ]}
            >
              ALREADY ADDED
            </Text>
          ) : null}
        </View>
        {subFragments.length > 0 ? (
          <Text
            style={[styles.sub, { color: colors.muted, fontFamily: 'Figtree 400' }]}
            numberOfLines={1}
          >
            {subFragments.join(' · ')}
          </Text>
        ) : null}
        {undated ? (
          <Text style={[styles.sub, { color: colors.muted, fontFamily: 'Figtree 400' }]}>
            No date in the email. {flow.onReview ? 'Review it to add one.' : 'Add this one by hand.'}
          </Text>
        ) : null}
        {ticket.kind_hint ? (
          <Text style={[styles.kind, { color: colors.faint, fontFamily: 'Figtree 400' }]}>
            {ticket.kind_hint.toUpperCase()}
            {ticket.confidence ? ` · ${ticket.confidence.toUpperCase()} CONFIDENCE` : ''}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
  if (!flow.onReview) return row;
  return (
    <View style={[styles.line, { borderBottomColor: colors.rule }]}>
      {row}
      <Pressable
        onPress={() => flow.onReview?.(key)}
        accessibilityRole="button"
        accessibilityLabel={`Review ${name}`}
        testID={`import-review-${key}`}
        style={styles.review}
      >
        <Text style={[styles.reviewText, { color: colors.accentStrong }]}>Review</Text>
      </Pressable>
    </View>
  );
}

function Checkbox({
  checked,
  disabled,
}: {
  checked: boolean;
  disabled?: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const borderColor = disabled ? colors.rule : checked ? colors.accent : colors.ruleStrong;
  const bg = checked && !disabled ? colors.accent : 'transparent';
  return (
    <View style={[styles.checkbox, { borderColor, backgroundColor: bg }]}>
      {checked && !disabled ? (
        <Check size={12} color={colors.accentText} strokeWidth={3} />
      ) : null}
    </View>
  );
}

function Stat({
  value,
  label,
  emphasize,
  faint,
}: {
  value: number;
  label: string;
  emphasize?: boolean;
  faint?: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const valueColor = emphasize ? colors.accentStrong : faint ? colors.faint : colors.ink;
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, { color: valueColor, fontFamily: 'Figtree 400' }]}>
        {value}
      </Text>
      <Text style={[styles.statLabel, { color: colors.faint, fontFamily: 'Figtree 400' }]}>
        {label}
      </Text>
    </View>
  );
}

function Sep(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return <Text style={{ color: colors.faint }}>·</Text>;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  filterInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  statsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  statsInner: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  selectAll: {
    fontSize: 12,
    fontWeight: '500',
    textTransform: 'uppercase',
  },
  stat: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  statValue: {
    fontSize: 12,
    fontWeight: '600',
  },
  statLabel: {
    fontSize: 12,
  },
  list: {
    flex: 1,
  },
  limitNotice: {
    marginHorizontal: 16,
    marginTop: 10,
  },
  truncated: {
    fontSize: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    textAlign: 'center',
  },
  empty: {
    fontSize: 12,
    textAlign: 'center',
    paddingHorizontal: 16,
    paddingVertical: 28,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowBeside: { flex: 1, minWidth: 0, borderBottomWidth: 0, paddingRight: 4 },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  review: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: 12 },
  reviewText: { fontFamily: 'Figtree 700', fontSize: 14 },
  rowBody: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  dupBadge: {
    fontSize: 12,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: RADII.xs,
    overflow: 'hidden',
  },
  sub: {
    fontSize: 12,
    lineHeight: 16,
  },
  kind: {
    fontSize: 12,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: RADII.xs,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
});
