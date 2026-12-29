/**
 * ConfidenceBanner (mobile) — pre-show banner shown at the top of the
 * Setlist tab. Mirrors the `.setlist-banner` block on web: big confidence
 * number, archetype label, and a source line tied to the prediction's
 * tour name + sample size.
 *
 * The post-show variant (`PlayedCountBanner`) uses the same chrome but
 * renders the actual song count.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';

export type Archetype = 'STABLE' | 'ROTATING' | 'THEATRICAL' | 'IMPROVISED';

export interface ConfidenceBannerProps {
  confidence: number;
  sampleSize: number;
  tourName: string | null;
  archetype: Archetype;
  subCopy?: string;
}

const SET_KIND: Record<Archetype, string> = {
  STABLE: 'Steady set',
  ROTATING: 'Rotating set',
  THEATRICAL: 'Fixed show',
  IMPROVISED: 'Improvised set',
};

export function ConfidenceBanner({
  confidence,
  sampleSize,
  tourName,
  archetype,
  subCopy,
}: ConfidenceBannerProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const pct = Math.round(confidence * 100);
  return (
    <View
      testID={`setlist-confidence-banner-${archetype.toLowerCase()}`}
      style={[
        styles.banner,
        { backgroundColor: colors.surface },
      ]}
    >
      <View style={styles.lead}>
        <Text style={[styles.number, { color: colors.accentStrong }]}>
          {pct}
          <Text style={[styles.pct, { color: colors.accentStrong }]}>%</Text>
        </Text>
        <View>
          <Text style={[styles.smallLabel, { color: colors.faint }]}>
            Confidence
          </Text>
          <Text style={[styles.smallValue, { color: colors.muted }]}>
            {SET_KIND[archetype]}
          </Text>
        </View>
      </View>
      <View style={styles.source}>
        <Text style={[styles.sourceLabel, { color: colors.faint }]}>
          Predicted from
        </Text>
        <Text style={[styles.sourceLine, { color: colors.ink }]}>
          {tourName ? `${tourName} · ` : ''}
          {sampleSize} recent setlist{sampleSize === 1 ? '' : 's'}
        </Text>
        {subCopy ? (
          <Text style={[styles.sourceSub, { color: colors.muted }]}>
            {subCopy}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export interface PlayedCountBannerProps {
  total: number;
}

export function PlayedCountBanner({ total }: PlayedCountBannerProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View
      testID="setlist-actual-banner"
      style={[
        styles.banner,
        { backgroundColor: colors.surface },
      ]}
    >
      <View style={styles.lead}>
        <Text style={[styles.number, { color: colors.ink }]}>{total}</Text>
        <View>
          <Text style={[styles.smallLabel, { color: colors.faint }]}>
            Songs played
          </Text>
          <Text style={[styles.smallValue, { color: colors.accentStrong }]}>
            Confirmed
          </Text>
        </View>
      </View>
      <View style={styles.source}>
        <Text style={[styles.sourceLabel, { color: colors.faint }]}>
          Source of truth
        </Text>
        <Text style={[styles.sourceLine, { color: colors.ink }]}>
          setlist.fm + your edits
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Datebook: a filled card inside the tab's 16pt gutter, no rule.
  banner: {
    marginHorizontal: 16,
    marginTop: 4,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: RADII.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  lead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  number: {
    fontFamily: 'Figtree 800',
    fontSize: 28,
    lineHeight: 32,
    fontVariant: ['tabular-nums'],
  },
  pct: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
  },
  smallLabel: {
    fontFamily: 'Figtree 500',
    fontSize: 12,
    lineHeight: 16,
  },
  smallValue: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
    lineHeight: 18,
  },
  source: {
    flex: 1,
    minWidth: 0,
  },
  sourceLabel: {
    fontFamily: 'Figtree 500',
    fontSize: 12,
    lineHeight: 16,
  },
  sourceLine: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
    lineHeight: 18,
    marginTop: 1,
  },
  sourceSub: {
    fontFamily: 'Figtree 400',
    fontSize: 12,
    lineHeight: 16,
    marginTop: 4,
  },
});
