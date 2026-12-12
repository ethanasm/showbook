/**
 * CatalogRow — the Datebook list row behind VenueCard and ArtistCard: a
 * filled `surface` row (radius `md`, 68pt), a leading picture, the name,
 * a muted second line and a chevron. These rows have no secondary
 * actions, so the chevron stays and there is no More button. In the
 * tablet split view `selected` paints the raised-surface highlight.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import type { RowSubtitle } from '@/lib/catalog-display';
import { SubtitleLine } from './CatalogParts';

export function CatalogRow({
  leading,
  title,
  subtitle,
  onPress,
  selected,
  testID,
}: {
  leading: React.ReactNode;
  title: string;
  subtitle: RowSubtitle;
  onPress?: () => void;
  selected?: boolean;
  testID?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={selected === undefined ? undefined : { selected }}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: selected ? colors.surfaceRaised : colors.surface },
        pressed && { backgroundColor: colors.surfaceHover },
      ]}
    >
      {leading}
      <View style={styles.body}>
        <Text style={[styles.title, { color: colors.ink }]} numberOfLines={2}>
          {title}
        </Text>
        <SubtitleLine subtitle={subtitle} />
      </View>
      <View style={styles.chevron}>
        <ChevronRight size={20} color={colors.muted} strokeWidth={2} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 68,
    paddingVertical: 6,
    paddingLeft: 6,
    paddingRight: 4,
    borderRadius: RADII.md,
  },
  body: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontFamily: 'Geist Sans 700',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 20,
  },
  chevron: {
    paddingRight: 8,
  },
});
