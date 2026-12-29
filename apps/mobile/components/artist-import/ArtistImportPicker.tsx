/**
 * ArtistImportPicker (mobile) — list of a music service's
 * artists with checkboxes + TM-match status. Mirrors the web
 * `apps/web/components/preferences/ArtistImportPicker.tsx`.
 *
 * Datebook (plan Task 4.7): sentence-case labels, a filled filter field,
 * sub-labels in `muted` (not `faint`, which is for placeholders only).
 */

import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Check, Search, X } from '@/lib/icons';
import { MUSIC_SERVICE_NAME } from '@/lib/account-access';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { RemoteImage } from '../design-system';
import type {
  ImportableArtist,
  ArtistImportFlow,
} from '@/lib/artist-import/useArtistImport';

interface ArtistImportPickerProps {
  flow: ArtistImportFlow;
}

export function ArtistImportPicker({ flow }: ArtistImportPickerProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const [query, setQuery] = useState('');
  const trimmed = query.trim().toLowerCase();

  const filtered = useMemo(() => {
    const list = flow.artists ?? [];
    if (!trimmed) return list;
    return list.filter((a) => a.name.toLowerCase().includes(trimmed));
  }, [flow.artists, trimmed]);

  if (flow.phase === 'loading' || flow.phase === 'idle') {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.muted} />
        <Text style={[styles.centerLabel, { color: colors.muted }]}>
          {flow.service === 'spotify'
            ? 'Reading your Spotify follows…'
            : 'Reading your Apple Music library…'}
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={[styles.filterRow, { backgroundColor: colors.surfaceRaised }]}>
        <Search size={14} color={colors.muted} strokeWidth={2} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Filter artists…"
          placeholderTextColor={colors.faint}
          autoCorrect={false}
          autoCapitalize="none"
          style={[styles.filterInput, { color: colors.ink }]}
        />
        {query ? (
          <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear">
            <X size={14} color={colors.muted} strokeWidth={2} />
          </Pressable>
        ) : null}
      </View>

      <View
        style={[
          styles.statsBar,
          { borderBottomColor: colors.rule },
        ]}
      >
        <View style={styles.statsInner}>
          <Stat value={flow.counts.selected} label="selected" emphasize />
          <Sep />
          <Stat value={flow.counts.importable} label="importable" />
          <Sep />
          <Stat value={flow.counts.total} label={`from ${MUSIC_SERVICE_NAME[flow.service]}`} faint />
        </View>
        {flow.meta?.truncated ? (
          <Text style={[styles.selectAll, { color: colors.muted }]}>
            Checked {flow.meta.resolved} of {flow.meta.total}
          </Text>
        ) : null}
        {flow.counts.importable > 0 ? (
          <View style={styles.bulkActions}>
            {flow.counts.selected < flow.counts.importable ? (
              <Pressable
                onPress={flow.selectAll}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Select all artists"
              >
                <Text style={[styles.selectAll, { color: colors.muted }]}>
                  Select all
                </Text>
              </Pressable>
            ) : null}
            {flow.counts.selected > 0 &&
            flow.counts.selected < flow.counts.importable ? (
              <Text style={[styles.selectAll, { color: colors.faint }]}>·</Text>
            ) : null}
            {flow.counts.selected > 0 ? (
              <Pressable
                onPress={flow.deselectAll}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Deselect all artists"
              >
                <Text style={[styles.selectAll, { color: colors.muted }]}>
                  Deselect all
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
        {filtered.length === 0 ? (
          <Text style={[styles.empty, { color: colors.muted }]}>
            {trimmed
              ? 'No artists match your filter.'
              : flow.meta?.truncated
                ? "Couldn't check your artists on Ticketmaster yet. Try again later."
                : flow.service === 'spotify'
                ? 'Spotify returned no followed artists.'
                : 'There are no artists in your Apple Music library.'}
          </Text>
        ) : (
          filtered.map((row) => <ImportRow key={row.id} row={row} flow={flow} />)
        )}
      </ScrollView>
    </View>
  );
}

function ImportRow({
  row,
  flow,
}: {
  row: ImportableArtist;
  flow: ArtistImportFlow;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const importable = Boolean(row.tmMatch) && !row.alreadyFollowed;
  const checked = flow.selected.has(row.id);

  // Three states — already followed (locked, faded), unmatched (locked,
  // amber sub-label), importable (interactive). Match web semantics.
  let sub: string | null = null;
  if (row.alreadyFollowed) sub = 'Already following';
  else if (!row.tmMatch) sub = 'No Ticketmaster match';
  else if (row.genres.length > 0) sub = row.genres.slice(0, 2).join(' · ');

  return (
    <Pressable
      onPress={() => flow.toggle(row.id, importable)}
      disabled={!importable}
      style={({ pressed }) => [
        styles.row,
        {
          borderBottomColor: colors.rule,
          opacity: !importable ? 0.45 : pressed ? 0.7 : checked ? 1 : 0.7,
        },
      ]}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled: !importable }}
      accessibilityLabel={row.name}
    >
      <Checkbox checked={checked} disabled={!importable} />
      <RemoteImage
        uri={row.tmMatch?.imageUrl ?? row.imageUrl}
        name={row.name}
        kind="concert"
        size="custom"
        width={36}
        height={36}
        style={styles.thumb}
      />
      <View style={styles.body}>
        <Text style={[styles.name, { color: colors.ink }]} numberOfLines={1}>
          {row.name}
        </Text>
        {sub ? (
          <Text style={[styles.sub, { color: colors.muted }]} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </View>
    </Pressable>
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
  const borderColor = disabled ? colors.rule : checked ? colors.ink : colors.ruleStrong;
  const bg = checked && !disabled ? colors.ink : colors.bg;
  return (
    <View style={[styles.checkbox, { borderColor, backgroundColor: bg }]}>
      {checked && !disabled ? (
        <Check size={14} color={colors.bg} strokeWidth={3} />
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
  const valueColor = emphasize ? colors.ink : faint ? colors.muted : colors.ink;
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, { color: valueColor }]}>{value}</Text>
      <Text style={[styles.statLabel, { color: colors.muted }]}>{label}</Text>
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
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  centerLabel: {
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    marginHorizontal: 12,
    marginTop: 12,
    marginBottom: 4,
    paddingHorizontal: 14,
    borderRadius: RADII.sm,
  },
  filterInput: {
    flex: 1,
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.body.fontSize,
    paddingVertical: 10,
  },
  statsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  statsInner: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  selectAll: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    paddingVertical: 8,
  },
  bulkActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stat: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  statValue: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
  statLabel: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
  list: {
    flex: 1,
  },
  empty: {
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    textAlign: 'center',
    paddingHorizontal: 16,
    paddingVertical: 28,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: RADII.xs - 4,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumb: {
    borderRadius: RADII.pill,
  },
  body: {
    flex: 1,
    minWidth: 0,
  },
  name: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.body.fontSize,
  },
  sub: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    marginTop: 2,
  },
});
