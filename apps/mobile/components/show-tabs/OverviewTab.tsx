/**
 * OverviewTab (mobile) — Datebook: filled fact cells (Venue, State, Paid,
 * Seat; two up on a phone, four up in the centred iPad column), then the
 * lineup as avatar rows, an optional music-layer slot for the
 * FanLoyaltyRing (Phase 7), the tablet venue map and a footer slot.
 *
 * The state action, Tickets and Edit live in the screen's action bar
 * (`ShowActionBar`), not here. `actions` is still accepted for callers
 * that render their own and is drawn as a row of pills when given.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View, type DimensionValue } from 'react-native';
import { ChevronRight } from '@/lib/icons';

import { useTheme, type Kind } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { initialsFor } from '@/lib/show-detail-layout';
import { Button, RemoteImage } from '../design-system';
import { SectionFrame } from './SectionFrame';

export interface OverviewStatCell {
  label: string;
  value: string;
  sub?: string;
  onPress?: () => void;
}

export interface OverviewLineupEntry {
  performerId: string;
  name: string;
  role: string;
  characterName?: string | null;
  imageUrl?: string | null;
}

export interface OverviewAction {
  label: string;
  testID?: string;
  onPress?: () => void;
  href?: string;
  primary?: boolean;
  danger?: boolean;
  icon?: React.ReactNode;
}

export interface OverviewTabProps {
  cells: OverviewStatCell[];
  lineup: OverviewLineupEntry[];
  /**
   * Header for the performers section. Theatre shows label it "Cast";
   * everything else uses the default "Lineup".
   */
  lineupLabel?: string;
  /** Extra action pills; the screen's own actions are in its action bar. */
  actions?: OverviewAction[];
  /** When tickets go on sale (SaleCard), for a watched show. */
  saleSlot?: React.ReactNode;
  musicLayerSlot?: React.ReactNode;
  /** Inline venue mini-map (VenueMapCard), on iPad widths. */
  venueMapSlot?: React.ReactNode;
  /** The free pass on this show (`ShowPassCard`), which shows itself or nothing. */
  passSlot?: React.ReactNode;
  /** Rendered last (the Delete show button). */
  footerSlot?: React.ReactNode;
  /** Fact cells per row. */
  columns?: 2 | 4;
  /** Show kind, for the lineup avatar tint. */
  kind?: Kind;
  isPast: boolean;
  onOpenPerformer?: (performerId: string) => void;
}

const ROLE_LABEL: Record<string, string> = {
  headliner: 'Headliner',
  support: 'Support',
  cast: 'Cast',
};

export function OverviewTab({
  cells,
  lineup,
  lineupLabel = 'Lineup',
  actions,
  saleSlot,
  musicLayerSlot,
  venueMapSlot,
  passSlot,
  footerSlot,
  columns = 2,
  kind = 'concert',
  isPast,
  onOpenPerformer,
}: OverviewTabProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const cellBasis: DimensionValue = columns === 4 ? '23%' : '46%';
  return (
    <View testID="show-tab-overview">
      {saleSlot}
      <View style={styles.cellGrid}>
        {cells.map((cell) => {
          const content = (
            <>
              <Text style={[styles.cellLabel, { color: colors.muted }]}>{cell.label}</Text>
              <Text
                style={[
                  styles.cellValue,
                  { color: colors.ink },
                  cell.onPress ? styles.cellValueLink : null,
                ]}
                numberOfLines={1}
              >
                {cell.value}
              </Text>
              {cell.sub ? (
                <Text style={[styles.cellSub, { color: colors.muted }]} numberOfLines={1}>
                  {cell.sub}
                </Text>
              ) : null}
            </>
          );
          const base = [styles.cell, { flexBasis: cellBasis, backgroundColor: colors.surface }];
          if (cell.onPress) {
            return (
              <Pressable
                key={cell.label}
                onPress={cell.onPress}
                accessibilityRole="link"
                accessibilityLabel={`${cell.label} ${cell.value}`}
                style={({ pressed }) => [...base, pressed && { backgroundColor: colors.surfaceHover }]}
              >
                {content}
              </Pressable>
            );
          }
          return (
            <View key={cell.label} style={base}>
              {content}
            </View>
          );
        })}
      </View>

      {musicLayerSlot ? (
        <SectionFrame title={isPast ? 'Show shape' : 'Music layer'}>{musicLayerSlot}</SectionFrame>
      ) : null}

      <SectionFrame title={lineupLabel} count={lineup.length}>
        <View>
          {lineup.map((entry) => {
            const role = ROLE_LABEL[entry.role] ?? entry.role;
            const sub = entry.characterName ? `${role}, as ${entry.characterName}` : role;
            return (
              <Pressable
                key={entry.performerId}
                onPress={() => onOpenPerformer?.(entry.performerId)}
                accessibilityRole="button"
                accessibilityLabel={entry.name}
                style={({ pressed }) => [
                  styles.lineupRow,
                  pressed && { backgroundColor: colors.surfaceHover },
                ]}
              >
                {entry.imageUrl ? (
                  <RemoteImage
                    uri={entry.imageUrl}
                    name={entry.name}
                    kind={kind}
                    size="custom"
                    width={40}
                    height={40}
                    style={styles.avatar}
                  />
                ) : (
                  <View style={[styles.avatar, { backgroundColor: tokens.kindTint(kind) }]}>
                    <Text style={[styles.initials, { color: tokens.kindInk(kind) }]}>
                      {initialsFor(entry.name)}
                    </Text>
                  </View>
                )}
                <View style={styles.lineupText}>
                  <Text style={[styles.lineupName, { color: colors.ink }]} numberOfLines={1}>
                    {entry.name}
                  </Text>
                  <Text style={[styles.lineupRole, { color: colors.muted }]} numberOfLines={1}>
                    {sub}
                  </Text>
                </View>
                <ChevronRight size={18} color={colors.muted} strokeWidth={2} />
              </Pressable>
            );
          })}
          {lineup.length === 0 ? (
            <Text style={[styles.lineupEmpty, { color: colors.muted }]}>No performers listed yet.</Text>
          ) : null}
        </View>
      </SectionFrame>

      {passSlot}

      {venueMapSlot}

      {actions && actions.length > 0 ? (
        <View style={styles.actionRow}>
          {actions.map((action) => (
            <Button
              key={action.label}
              label={action.label}
              onPress={action.onPress ?? (() => undefined)}
              variant={action.primary ? 'primary' : 'secondary'}
              danger={action.danger ?? false}
              leftIcon={action.icon}
              testID={action.testID}
            />
          ))}
        </View>
      ) : null}

      {footerSlot}
    </View>
  );
}

const styles = StyleSheet.create({
  cellGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
  },
  cell: {
    flexGrow: 1,
    minWidth: 0,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: RADII.md,
    gap: 2,
  },
  cellLabel: {
    fontFamily: 'Figtree 600',
    fontSize: 12,
    lineHeight: 16,
  },
  cellValue: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
    lineHeight: 20,
  },
  cellValueLink: {
    textDecorationLine: 'underline',
  },
  cellSub: {
    fontFamily: 'Figtree 400',
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  lineupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 52,
    paddingVertical: 6,
    marginHorizontal: -8,
    paddingHorizontal: 8,
    borderRadius: RADII.sm,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  initials: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
  },
  lineupText: {
    flex: 1,
    minWidth: 0,
  },
  lineupName: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
    lineHeight: 20,
  },
  lineupRole: {
    fontFamily: 'Figtree 400',
    fontSize: 14,
    lineHeight: 18,
  },
  lineupEmpty: {
    fontFamily: 'Figtree 400',
    fontSize: 14,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 20,
  },
});
