/** A labelled text field in a sheet, with its problem or a hint under it. */

import React from 'react';
import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';

export function SheetField({
  label,
  error,
  hint,
  multiline,
  ...rest
}: TextInputProps & { label: string; error?: string | null; hint?: string | null }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: colors.ink }]}>{label}</Text>
      <TextInput
        {...rest}
        multiline={multiline}
        accessibilityLabel={label}
        placeholderTextColor={colors.faint}
        style={[styles.input, multiline && styles.tall, { color: colors.ink, backgroundColor: colors.surfaceRaised }]}
      />
      {error ? (
        <Text accessibilityRole="alert" style={[styles.label, { color: colors.danger }]}>
          {error}
        </Text>
      ) : hint ? (
        <Text accessibilityLiveRegion="polite" style={[styles.label, { color: colors.muted }]}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  label: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  input: {
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.body.fontSize,
    minHeight: 48,
    borderRadius: RADII.sm,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  tall: { minHeight: 88, textAlignVertical: 'top' },
});
