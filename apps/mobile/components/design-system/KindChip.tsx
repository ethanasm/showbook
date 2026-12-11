/**
 * KindChip — small pill naming a show kind. Datebook `.tag`: the kind's
 * tint behind its ink (`kindTint` / `kindInk`), no outline, pill radius.
 * Mirrors the web kind tag. The label keeps its uppercase treatment.
 */

import React from 'react';
import { Text, StyleSheet, View } from 'react-native';
import { useTheme, type Kind } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';

interface KindChipProps {
  kind: Kind;
  label: string;
}

export function KindChip({ kind, label }: KindChipProps): React.JSX.Element {
  const { tokens } = useTheme();
  return (
    <View style={[styles.container, { backgroundColor: tokens.kindTint(kind) }]}>
      <Text style={[styles.label, { color: tokens.kindInk(kind) }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: RADII.pill,
  },
  label: {
    fontFamily: 'Geist Sans 600',
    fontSize: 10.5,
    letterSpacing: 1.26,
    textTransform: 'uppercase',
  },
});
