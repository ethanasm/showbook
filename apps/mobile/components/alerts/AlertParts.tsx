/** What the sale card and the alert settings are made of. Website: `components/alerts/alerts.css`. */

import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type { LucideIcon } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';

export function AlertCard({
  children,
  style,
  testID,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <View testID={testID} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.ruleStrong }, style]}>
      {children}
    </View>
  );
}

export function AlertHeading({ children }: { children: string }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Text accessibilityRole="header" style={[styles.heading, { color: colors.ink }]}>
      {children}
    </Text>
  );
}

export function AlertSmall({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return <Text style={[styles.small, { color: colors.muted }]}>{children}</Text>;
}

export function AlertError({ children }: { children: string }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Text accessibilityRole="alert" style={[styles.small, { color: colors.danger }]}>
      {children}
    </Text>
  );
}

/** Something to know before reading on: a moved sale, notifications that are off. */
export function AlertNote({ Icon, title, text }: { Icon: LucideIcon; title: string; text: string }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <View style={[styles.note, { backgroundColor: colors.accentFaded }]} accessible accessibilityLabel={`${title}. ${text}`}>
      <Icon size={20} color={colors.accentStrong} strokeWidth={2} />
      <View style={styles.grow}>
        <Text style={[styles.strong, { color: colors.accentStrong }]}>{title}</Text>
        <Text style={[styles.small, { color: colors.accentStrong }]}>{text}</Text>
      </View>
    </View>
  );
}

export function AlertLink({
  Icon,
  label,
  onPress,
  role = 'button',
  testID,
}: {
  Icon?: LucideIcon;
  label: string;
  onPress: () => void;
  role?: 'button' | 'link';
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={role}
      accessibilityLabel={label}
      testID={testID}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
    >
      {Icon ? <Icon size={18} color={colors.accentStrong} strokeWidth={2} /> : null}
      <Text style={[styles.linkText, { color: colors.accentStrong }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  card: { gap: 12, padding: 18, borderWidth: 1, borderRadius: RADII.md },
  heading: { fontFamily: 'Figtree 800', fontSize: 21, letterSpacing: -0.6, lineHeight: 26 },
  small: { fontFamily: 'Figtree 400', fontSize: TYPE_RAMP.bodySmall.fontSize, lineHeight: 20 },
  strong: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.bodySmall.fontSize, lineHeight: 20 },
  note: { flexDirection: 'row', gap: 11, padding: 14, borderRadius: RADII.sm },
  link: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, alignSelf: 'flex-start' },
  linkText: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.bodySmall.fontSize, flexShrink: 1 },
});
