/** Pieces the schedule cards and their two pages share. Web twin: `apps/web/components/schedule/parts.tsx`. */

import React from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, ChevronRight, type LucideIcon } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { Button, ContentColumn, type ButtonProps } from '../design-system';

/** Reminders are push notifications, which only the iPhone app gets. */
export const PHONE_ONLY = 'Reminders go to the Showbook iPhone app. Turn on notifications there to get them.';

export function Card({ children, testID }: { children: React.ReactNode; testID?: string }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <View testID={testID} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.ruleStrong }]}>
      {children}
    </View>
  );
}

export function CardTitle({ children }: { children: string }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
      {children}
    </Text>
  );
}

export function CardText({ children, small }: { children: React.ReactNode; small?: boolean }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return <Text style={[small ? styles.small : styles.text, { color: colors.muted }]}>{children}</Text>;
}

/** Why a save in a popup failed. A toast would be behind it. */
export function CardError({ children }: { children: string }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Text accessibilityRole="alert" style={[styles.small, { color: colors.danger }]}>
      {children}
    </Text>
  );
}

/** A soft box for the one thing worth noticing in a card. */
export function Note({
  icon: Icon,
  title,
  ok = false,
  children,
}: {
  icon: LucideIcon;
  title: string;
  ok?: boolean;
  children: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const color = ok ? colors.positive : colors.accentStrong;
  return (
    <View style={[styles.note, { backgroundColor: ok ? `${colors.positive}24` : colors.accentFaded }]}>
      <Icon size={20} color={color} strokeWidth={2} />
      <View style={styles.grow}>
        <Text style={[styles.noteTitle, { color }]}>{title}</Text>
        <Text style={[styles.small, { color }]}>{children}</Text>
      </View>
    </View>
  );
}

/** A quiet gold action. */
export function TextAction({
  icon: Icon,
  label,
  onPress,
  disabled = false,
  link = false,
  selected,
}: {
  icon?: LucideIcon;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  link?: boolean;
  selected?: boolean;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={link ? 'link' : 'button'}
      accessibilityState={{ disabled, selected }}
      style={({ pressed }) => [styles.link, { opacity: disabled ? 0.56 : pressed ? 0.7 : 1 }]}
    >
      {Icon ? <Icon size={19} color={colors.accentStrong} strokeWidth={2} /> : null}
      <Text style={[styles.linkText, { color: colors.accentStrong }]}>{label}</Text>
    </Pressable>
  );
}

/** A row that leads somewhere, with its icon on a tile. */
export function TileRow({
  icon: Icon,
  label,
  detail,
  onPress,
  testID,
}: {
  icon: LucideIcon;
  label: string;
  detail?: string;
  onPress: () => void;
  testID?: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      testID={testID}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceRaised }]}
    >
      <View style={[styles.tile, { backgroundColor: colors.surfaceRaised }]}>
        <Icon size={20} color={colors.ink} strokeWidth={2} />
      </View>
      <View style={styles.grow}>
        <Text style={[styles.rowLabel, { color: colors.ink }]}>{label}</Text>
        {detail ? <Text style={[styles.small, { color: colors.muted }]}>{detail}</Text> : null}
      </View>
      <ChevronRight size={18} color={colors.muted} strokeWidth={2} />
    </Pressable>
  );
}

/** A full-width button inside a card. */
export function CardButton({
  icon: Icon,
  variant = 'primary',
  ...props
}: Omit<ButtonProps, 'leftIcon' | 'fullWidth' | 'style' | 'size'> & { icon?: LucideIcon }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const color = props.danger ? colors.danger : variant === 'primary' ? colors.accentText : colors.ink;
  return (
    <Button
      {...props}
      variant={variant}
      fullWidth
      leftIcon={Icon ? <Icon size={19} color={color} strokeWidth={2} /> : undefined}
      style={[styles.button, variant === 'secondary' && { backgroundColor: colors.surfaceHover }]}
    />
  );
}

/** A short page opened from a show or from Settings. */
export function SmallPage({
  title,
  back,
  children,
}: {
  title: string;
  /** Where Back goes when the page was opened by a link. */
  back: Href;
  children: React.ReactNode;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 40 + insets.bottom }}>
        <ContentColumn kind="list" style={styles.page}>
          <View>
            <Pressable
              onPress={() => (router.canGoBack() ? router.back() : router.replace(back))}
              accessibilityRole="button"
              accessibilityLabel="Back"
              style={styles.back}
            >
              <ArrowLeft size={19} color={colors.muted} strokeWidth={2} />
              <Text style={[styles.backText, { color: colors.muted }]}>Back</Text>
            </Pressable>
            <Text accessibilityRole="header" style={[styles.heading, { color: colors.ink }]}>
              {title}
            </Text>
          </View>
          {children}
        </ContentColumn>
      </ScrollView>
    </View>
  );
}

/** Opens another app or the browser, and says so when nothing could. */
export function useOpenUrl(showError: (text: string) => void): (url: string, failed?: string) => void {
  return (url, failed = "Couldn't open that. Try again.") => {
    Linking.openURL(url).catch(() => showError(failed));
  };
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  card: { borderWidth: 1, borderRadius: 20, padding: 18, gap: 14 },
  title: { fontSize: 21, lineHeight: 26, fontFamily: 'Figtree 700', letterSpacing: -0.5 },
  text: { fontSize: 16, lineHeight: 23, fontFamily: 'Figtree 400' },
  small: { fontSize: 14, lineHeight: 20, fontFamily: 'Figtree 400' },
  note: { flexDirection: 'row', gap: 12, padding: 15, borderRadius: 15 },
  noteTitle: { fontSize: 15, lineHeight: 21, fontFamily: 'Figtree 700' },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 4,
  },
  linkText: { flexShrink: 1, fontSize: 15, lineHeight: 20, fontFamily: 'Figtree 700' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    minHeight: 62,
    paddingVertical: 8,
    paddingHorizontal: 5,
    borderRadius: 14,
  },
  tile: { width: 44, height: 44, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { fontSize: 16, lineHeight: 21, fontFamily: 'Figtree 700' },
  button: { borderRadius: 14, minHeight: 48 },
  page: { paddingHorizontal: 20, gap: 14 },
  back: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 10, minHeight: 44, paddingRight: 12 },
  backText: { fontSize: 15, lineHeight: 20, fontFamily: 'Figtree 600' },
  heading: { fontSize: 29, lineHeight: 34, fontFamily: 'Figtree 800', letterSpacing: -1.1, marginTop: 2 },
});
