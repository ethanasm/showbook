/** The word "terms" or "privacy policy" inside a sentence, opening the page on the website. */

import React from 'react';
import { Linking, Text } from 'react-native';

import { API_URL } from '@/lib/env';
import { useTheme } from '@/lib/theme';

export function LegalLink({
  path,
  label,
  color,
}: {
  path: string;
  label: string;
  /** Defaults to the theme's ink. */
  color?: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Text
      accessibilityRole="link"
      onPress={() => {
        if (API_URL) void Linking.openURL(`${API_URL}${path}`);
      }}
      style={{ color: color ?? colors.ink, textDecorationLine: 'underline' }}
    >
      {label}
    </Text>
  );
}
