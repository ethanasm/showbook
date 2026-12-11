/**
 * EmptyState — centered placeholder for empty list/screen states.
 *
 * Datebook: the icon sits in a filled `surfaceRaised` tile (radius `lg`),
 * the title is Figtree 800, the subtitle `muted`, and the optional CTA is
 * the primary (accent) pill `Button`. The icon slot accepts any React node
 * (typically a lucide icon at size 32-40).
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { Button } from './design-system/Button';

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  subtitle?: string;
  cta?: { label: string; onPress: () => void };
}

export function EmptyState({ icon, title, subtitle, cta }: EmptyStateProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;

  return (
    <View style={styles.container}>
      {icon && (
        <View style={[styles.iconWrapper, { backgroundColor: colors.surfaceRaised }]}>{icon}</View>
      )}

      <Text style={[styles.title, { color: colors.ink }]}>{title}</Text>

      {subtitle && (
        <Text style={[styles.subtitle, { color: colors.muted }]}>{subtitle}</Text>
      )}

      {cta && <Button label={cta.label} onPress={cta.onPress} style={styles.cta} />}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    paddingHorizontal: 32,
    gap: 10,
  },
  iconWrapper: {
    width: 68,
    height: 68,
    borderRadius: RADII.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  title: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
    letterSpacing: TYPE_RAMP.sectionTitle.fontSize * -0.02,
    textAlign: 'center',
  },
  subtitle: {
    fontFamily: 'Geist Sans 400',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: TYPE_RAMP.body.lineHeight,
    textAlign: 'center',
    maxWidth: 300,
  },
  cta: {
    alignSelf: 'center',
    marginTop: 8,
  },
});
