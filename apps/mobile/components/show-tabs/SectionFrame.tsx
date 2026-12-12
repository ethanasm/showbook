/**
 * SectionFrame (mobile) — mirror of the web `SectionFrame`. Datebook
 * heading: the title in Figtree 800 with an optional muted count beside
 * it ("Lineup 2"), then the children.
 * Used inside every show-detail tab body so headings carry a consistent
 * rhythm across the 4-tab layout.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/lib/theme';

export interface SectionFrameProps {
  title: string;
  count?: number;
  children: React.ReactNode;
  testID?: string;
}

export function SectionFrame({
  title,
  count,
  children,
  testID,
}: SectionFrameProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View
      style={styles.section}
      testID={testID ?? `show-section-${title.toLowerCase().replace(/\s+/g, '-')}`}
    >
      <View style={styles.header}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
          {title}
        </Text>
        {count !== undefined ? (
          <Text style={[styles.count, { color: colors.muted }]}> {count}</Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    paddingHorizontal: 16,
    paddingTop: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginBottom: 10,
  },
  title: {
    fontFamily: 'Figtree 800',
    fontSize: 20,
    lineHeight: 24,
    letterSpacing: -0.3,
  },
  count: {
    fontFamily: 'Geist Sans 500',
    fontSize: 20,
    lineHeight: 24,
    fontVariant: ['tabular-nums'],
  },
});
