/** Apple asks for this credit wherever its preview clips play. */

import React from 'react';
import { StyleSheet, Text } from 'react-native';

import { useTheme } from '@/lib/theme';

export function PreviewCredit(): React.JSX.Element {
  const { tokens } = useTheme();
  return (
    <Text
      testID="preview-credit"
      style={[styles.text, { color: tokens.colors.muted }]}
    >
      Song previews provided courtesy of iTunes.
    </Text>
  );
}

const styles = StyleSheet.create({
  text: {
    fontFamily: 'Figtree 500',
    fontSize: 12,
    letterSpacing: 0.3,
    lineHeight: 16,
    paddingHorizontal: 20,
    paddingTop: 10,
  },
});
