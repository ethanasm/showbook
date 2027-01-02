/** The cards, lines, links and rows of the show page, as on the website. */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ChevronRight, type LucideIcon } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';

/** A card: a title, an optional gold action beside it, and its lines. */
export function ShowCard({
  title,
  action,
  children,
  testID,
}: {
  title: string;
  action?: React.ReactNode;
  children?: React.ReactNode;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <View testID={testID} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.rule }]}>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
          {title}
        </Text>
        {action}
      </View>
      {children}
    </View>
  );
}

/** A paragraph in a card. */
export function CardText({ children, small = false }: { children: React.ReactNode; small?: boolean }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return <Text style={[small ? styles.small : styles.text, { color: colors.muted }]}>{children}</Text>;
}

export function CardLines({ lines }: { lines: readonly (readonly [label: string, value: string | null | undefined])[] }): React.JSX.Element | null {
  const { colors } = useTheme().tokens;
  const shown = lines.filter(([, value]) => value);
  if (shown.length === 0) return null;
  return (
    <View>
      {shown.map(([label, value], i) => (
        <View
          key={label}
          accessible
          style={[styles.line, i > 0 && { borderTopWidth: 1, borderTopColor: colors.rule }, i === 0 && styles.first, i === shown.length - 1 && styles.last]}
        >
          <Text style={[styles.small, styles.label, { color: colors.muted }]}>{label}</Text>
          <Text style={[styles.value, { color: colors.ink }]}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

/** Gold words with an icon. */
export function CardLink({
  icon: Icon,
  label,
  onPress,
  accessibilityLabel,
  testID,
}: {
  icon?: LucideIcon;
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      testID={testID}
      style={({ pressed }) => [styles.link, { opacity: pressed ? 0.6 : 1 }]}
    >
      {Icon ? <Icon size={18} color={colors.accentStrong} strokeWidth={2} /> : null}
      <Text style={[styles.linkText, { color: colors.accentStrong }]}>{label}</Text>
    </Pressable>
  );
}

/** An icon, a title and a line under it, leading somewhere. */
export function ShowRowLink({
  icon: Icon,
  title,
  sub,
  onPress,
  ruled = false,
  testID,
}: {
  icon: LucideIcon;
  title: string;
  sub?: string;
  onPress: () => void;
  /** A line above it, for every row after the first. */
  ruled?: boolean;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={sub ? `${title}, ${sub}` : title}
      testID={testID}
      style={({ pressed }) => [
        styles.row,
        ruled && { borderTopWidth: 1, borderTopColor: colors.rule },
        pressed && { backgroundColor: colors.surfaceHover },
      ]}
    >
      <View style={[styles.rowIcon, { backgroundColor: colors.surfaceRaised }]}>
        <Icon size={20} color={colors.ink} strokeWidth={2} />
      </View>
      <View style={styles.rowText}>
        <Text style={[styles.rowTitle, { color: colors.ink }]}>{title}</Text>
        {sub ? <Text style={[styles.small, { color: colors.muted }]}>{sub}</Text> : null}
      </View>
      <ChevronRight size={18} color={colors.muted} strokeWidth={2} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { padding: 18, borderWidth: 1, borderRadius: 20, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 44 },
  title: { flexShrink: 1, fontFamily: 'Figtree 700', fontSize: 20, lineHeight: 25, letterSpacing: -0.6 },
  text: { fontFamily: 'Figtree 400', fontSize: 16, lineHeight: 23 },
  small: { fontFamily: 'Figtree 400', fontSize: 14, lineHeight: 20 },
  line: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 16, paddingVertical: 13 },
  first: { paddingTop: 2 },
  last: { paddingBottom: 2 },
  label: { flexShrink: 0 },
  value: { flexShrink: 1, textAlign: 'right', fontFamily: 'Figtree 700', fontSize: 16, lineHeight: 21, fontVariant: ['tabular-nums'] },
  link: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 8, minHeight: 44, minWidth: 44, paddingHorizontal: 4 },
  linkText: { fontFamily: 'Figtree 700', fontSize: 14, lineHeight: 19 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 72, paddingVertical: 13, paddingHorizontal: 5 },
  rowIcon: { width: 44, height: 44, borderRadius: RADII.md, alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { fontFamily: 'Figtree 700', fontSize: 16, lineHeight: 21 },
});
