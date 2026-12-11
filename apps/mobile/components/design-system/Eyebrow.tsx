/**
 * Eyebrow — small-caps mono label used above hero titles and section headers.
 * Mirrors the web `.eyebrow` rule (11pt, 0.22em tracking, uppercase, accent).
 */

import React from 'react';
import { Text, type TextStyle, type StyleProp } from 'react-native';
import { useTheme } from '@/lib/theme';

interface EyebrowProps {
  children: React.ReactNode;
  style?: StyleProp<TextStyle>;
  color?: string;
}

export function Eyebrow({ children, style, color }: EyebrowProps): React.JSX.Element {
  const { tokens } = useTheme();
  return (
    <Text
      style={[
        {
          fontFamily: 'Geist Mono 500',
          fontSize: 11,
          letterSpacing: 2.4,
          textTransform: 'uppercase',
          color: color ?? tokens.colors.accentStrong,
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}
