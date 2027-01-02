/** A yellow text link on Home: "All shows", "See all", "Schedule, directions and entry". */

import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { ChevronRight, type LucideIcon } from '@/lib/icons';
import { useTheme } from '@/lib/theme';

export interface HomeLinkProps {
  label: string;
  /** What VoiceOver says, where the label needs its heading. */
  accessibilityLabel?: string;
  Icon?: LucideIcon;
  onward?: boolean;
  onPress: () => void;
  testID?: string;
}

export function HomeLink({ label, accessibilityLabel, Icon, onward, onPress, testID }: HomeLinkProps): React.JSX.Element {
  const color = useTheme().tokens.colors.accentStrong;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
    >
      {Icon ? <Icon size={19} color={color} strokeWidth={2} /> : null}
      <Text style={[styles.label, { color }]}>{label}</Text>
      {onward ? <ChevronRight size={18} color={color} strokeWidth={2} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  pressed: { opacity: 0.6 },
  label: { fontFamily: 'Figtree 700', fontSize: 14, lineHeight: 19, flexShrink: 1 },
});
