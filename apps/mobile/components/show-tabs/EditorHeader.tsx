/**
 * EditorHeader — Datebook header for the show sub-editors (setlist
 * composer, add media, tag media).
 *
 * Back sits in a 44pt `surfaceRaised` disc, the title is Figtree 800 at
 * 20 with an optional muted subtitle under it, and the right slot takes
 * the screen's commit action (usually `SavePill`). No bottom rule: the
 * page `bg` runs straight into the content.
 */

import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronLeft } from 'lucide-react-native';

import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';

export interface EditorHeaderProps {
  title: string;
  subtitle?: string | null;
  onBack: () => void;
  backLabel?: string;
  backTestID?: string;
  right?: React.ReactNode;
}

export function EditorHeader({
  title,
  subtitle,
  onBack,
  backLabel = 'Back',
  backTestID,
  right,
}: EditorHeaderProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View style={styles.row}>
      <Pressable
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel={backLabel}
        testID={backTestID}
        style={({ pressed }) => [
          styles.disc,
          { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
        ]}
      >
        <ChevronLeft size={22} color={colors.ink} strokeWidth={2.2} />
      </Pressable>
      <View style={styles.copy}>
        <Text style={[styles.title, { color: colors.ink }]} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: colors.muted }]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? <View style={styles.right}>{right}</View> : null}
    </View>
  );
}

export interface SavePillProps {
  onPress: () => void;
  saving?: boolean;
  disabled?: boolean;
  label?: string;
  accessibilityLabel?: string;
  testID?: string;
}

/** Yellow commit pill for an editor header. */
export function SavePill({
  onPress,
  saving = false,
  disabled = false,
  label = 'Save',
  accessibilityLabel,
  testID,
}: SavePillProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const inactive = disabled || saving;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inactive, busy: saving }}
      testID={testID}
      style={({ pressed }) => [
        styles.pill,
        { backgroundColor: colors.accent, opacity: disabled && !saving ? 0.5 : pressed ? 0.85 : 1 },
      ]}
    >
      {saving ? (
        <ActivityIndicator size="small" color={colors.accentText} />
      ) : (
        <Text style={[styles.pillText, { color: colors.accentText }]}>{label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
  },
  disc: {
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontFamily: 'Figtree 800',
    fontSize: 20,
    lineHeight: 24,
  },
  subtitle: {
    fontFamily: 'Geist Sans 500',
    fontSize: 14,
    lineHeight: 18,
    marginTop: 1,
  },
  right: {
    flexShrink: 0,
  },
  pill: {
    minWidth: 76,
    height: 44,
    paddingHorizontal: 20,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillText: {
    fontFamily: 'Geist Sans 700',
    fontSize: 16,
  },
});
