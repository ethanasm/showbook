/**
 * The pieces of the screens around Showbook Pro: a step with a way back, cards,
 * notes and links. Web twin: `apps/web/components/pro-parts.tsx`.
 */

import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, ChevronRight, type LucideIcon } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { Button, ContentColumn, type ButtonProps } from './design-system';

export function ProStep({
  title,
  intro,
  onBack,
  backLabel = 'Back',
  testID,
  children,
}: {
  title: string;
  intro?: string;
  onBack: () => void;
  backLabel?: string;
  testID: string;
  children?: React.ReactNode;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }} testID={testID}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: 32 + insets.bottom }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <ContentColumn kind="form" style={styles.column}>
          <Pressable onPress={onBack} accessibilityRole="button" testID="pro-back" style={styles.back}>
            <ArrowLeft size={18} color={colors.muted} strokeWidth={2} />
            <Text style={[styles.backLabel, { color: colors.muted }]}>{backLabel}</Text>
          </Pressable>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
            {title}
          </Text>
          {intro ? <ProText size="body">{intro}</ProText> : null}
          {children}
        </ContentColumn>
      </ScrollView>
    </View>
  );
}

export function ProCard({
  title,
  icon: Icon,
  gold = false,
  roomy = false,
  aside,
  testID,
  children,
}: {
  title?: string;
  icon?: LucideIcon;
  gold?: boolean;
  /** More air, for a card with buttons in it. */
  roomy?: boolean;
  /** Small, across from the title. */
  aside?: string;
  testID?: string;
  children?: React.ReactNode;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <View
      testID={testID}
      style={[
        styles.card,
        roomy && { gap: 12 },
        gold
          ? { backgroundColor: colors.accentFaded, borderColor: colors.accentStrong }
          : { backgroundColor: colors.surface, borderColor: colors.ruleStrong },
      ]}
    >
      {title ? (
        <View style={styles.cardHead}>
          <Text accessibilityRole="header" style={[styles.cardTitle, { color: gold ? colors.accentStrong : colors.ink }]}>
            {title}
          </Text>
          {Icon ? <Icon size={22} color={colors.ink} strokeWidth={2} /> : null}
          {aside ? <ProText>{aside}</ProText> : null}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function ProNote({
  icon: Icon,
  title,
  gold = false,
  testID,
  children,
}: {
  icon: LucideIcon;
  title: string;
  gold?: boolean;
  testID?: string;
  children?: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const color = gold ? colors.accentStrong : colors.ink;
  return (
    <View testID={testID} style={[styles.note, { backgroundColor: gold ? colors.accentFaded : colors.surfaceRaised }]}>
      <Icon size={20} color={color} strokeWidth={2} />
      <View style={styles.fill}>
        <Text style={[styles.small, styles.bold, { color }]}>{title}</Text>
        {children ? <Text style={[styles.small, { color }]}>{children}</Text> : null}
      </View>
    </View>
  );
}

export function ProText({
  size = 'small',
  testID,
  children,
}: {
  size?: 'small' | 'body';
  testID?: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Text testID={testID} style={[size === 'body' ? styles.bodyText : styles.small, { color: colors.muted }]}>
      {children}
    </Text>
  );
}

export function ProLine({ label, value, last = false }: { label: string; value: string; last?: boolean }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <View
      accessible
      style={[styles.line, !last && { borderBottomWidth: 1, borderBottomColor: colors.ruleStrong }]}
    >
      <Text style={[styles.bodyText, { color: colors.muted }]}>{label}</Text>
      <Text style={[styles.bodyText, styles.bold, styles.shrink, { color: colors.ink }]}>{value}</Text>
    </View>
  );
}

export function ProLink({
  label,
  icon: Icon,
  onPress,
  disabled = false,
  small = false,
  testID,
}: {
  label: string;
  icon?: LucideIcon;
  onPress: () => void;
  disabled?: boolean;
  small?: boolean;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      testID={testID}
      style={[styles.link, disabled && { opacity: 0.5 }]}
    >
      {Icon ? <Icon size={18} color={colors.accentStrong} strokeWidth={2} /> : null}
      <Text style={[small ? styles.small : styles.bodyText, styles.bold, styles.shrink, { color: colors.accentStrong }]}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A row that leads out of the screen. Without `onPress` it only says something. */
export function ProRow({
  icon: Icon,
  title,
  detail,
  onPress,
  first = false,
  testID,
}: {
  icon: LucideIcon;
  title: string;
  detail: string;
  onPress?: () => void;
  first?: boolean;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessible
      accessibilityRole={onPress ? 'link' : undefined}
      accessibilityLabel={`${title}. ${detail}`}
      testID={testID}
      style={[styles.row, !first && { borderTopWidth: 1, borderTopColor: colors.ruleStrong }]}
    >
      <View style={[styles.rowIcon, { backgroundColor: colors.surfaceRaised }]}>
        <Icon size={20} color={colors.ink} strokeWidth={2} />
      </View>
      <View style={styles.fill}>
        <Text style={[styles.bodyText, styles.bold, { color: colors.ink }]}>{title}</Text>
        <Text style={[styles.small, { color: colors.muted }]}>{detail}</Text>
      </View>
      {onPress ? <ChevronRight size={18} color={colors.ink} strokeWidth={2} /> : null}
    </Pressable>
  );
}

/** The full-width buttons of these screens. `outline` is the way out next to a purchase. */
export function ProButton({
  outline = false,
  style,
  ...props
}: Omit<ButtonProps, 'fullWidth'> & { outline?: boolean; style?: StyleProp<ViewStyle> }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Button
      {...props}
      variant={outline ? 'ghost' : props.variant}
      lines={2}
      fullWidth
      style={[styles.button, outline && { borderWidth: 1, borderColor: colors.muted }, style]}
    />
  );
}

const styles = StyleSheet.create({
  column: { paddingHorizontal: 20, gap: 16 },
  back: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 8, minHeight: 44, paddingRight: 12 },
  backLabel: { fontFamily: 'Figtree 600', fontSize: TYPE_RAMP.body.fontSize },
  title: { ...TYPE_RAMP.screenTitle, letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.035, marginTop: -8 },
  card: { borderRadius: RADII.md, borderWidth: 1, padding: 16, gap: 8 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  cardTitle: { fontFamily: 'Figtree 800', fontSize: 19, lineHeight: 24, letterSpacing: -0.4, flexShrink: 1 },
  note: { flexDirection: 'row', gap: 12, padding: 14, borderRadius: RADII.sm },
  fill: { flex: 1 },
  small: { fontFamily: 'Figtree 400', fontSize: 14, lineHeight: 20 },
  bodyText: { fontFamily: 'Figtree 400', fontSize: TYPE_RAMP.body.fontSize, lineHeight: TYPE_RAMP.body.lineHeight },
  bold: { fontFamily: 'Figtree 700' },
  shrink: { flexShrink: 1 },
  line: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 16, paddingVertical: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 10 },
  rowIcon: { width: 44, height: 44, borderRadius: RADII.sm, alignItems: 'center', justifyContent: 'center' },
  link: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 8, minHeight: 44 },
  button: { borderRadius: RADII.sm, minHeight: 48 },
});
