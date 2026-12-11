/**
 * FormField — uppercase faint label + themed TextInput in a single
 * leaf component. Replaces the per-screen `Field` + `Input` helpers
 * that the add/form and show/[id]/edit screens were both defining
 * with identical typography + border treatment.
 *
 * Datebook `.fld` / `.in`: the input is a filled `surfaceRaised` field,
 * radius `sm`, 48pt tall, with no outline at rest; a 1px border appears
 * only for an error (`danger`) or a chat-filled highlight (`accentStrong`).
 * The label keeps its uppercase treatment in `muted` (body-text contrast).
 *
 * The `children` slot keeps the door open for screens that need a
 * custom control under the label (date picker, segmented control,
 * venue typeahead) — pass `children` instead of `value` /
 * `onChangeText` and the underlying TextInput is skipped.
 */

import React from 'react';
import { View, Text, TextInput, StyleSheet, type TextInputProps } from 'react-native';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';

export interface FormFieldProps extends Omit<TextInputProps, 'style'> {
  label: string;
  error?: string;
  /** Override the wrapper width — used by Row layouts. */
  flex?: number;
  /**
   * Optional control slot. When provided the embedded TextInput is
   * skipped — the label still renders, and the caller's node fills
   * the input area. `value` / `onChangeText` and other TextInputProps
   * are ignored in that mode.
   */
  children?: React.ReactNode;
  /**
   * Briefly marks a field the Add chat just filled: accent label and,
   * for the built-in input, an accent border.
   */
  highlighted?: boolean;
}

export function FormField({
  label,
  error,
  flex,
  children,
  multiline,
  highlighted,
  ...inputProps
}: FormFieldProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View style={[styles.field, flex !== undefined && { flex }]}>
      <Text style={[styles.label, { color: highlighted ? colors.accentStrong : colors.muted }]}>
        {label.toUpperCase()}
      </Text>
      {children ?? (
        <TextInput
          {...inputProps}
          multiline={multiline}
          placeholderTextColor={colors.faint}
          style={[
            styles.input,
            {
              color: colors.ink,
              borderColor: error ? colors.danger : highlighted ? colors.accentStrong : 'transparent',
              backgroundColor: colors.surfaceRaised,
            },
            multiline && styles.multiline,
          ]}
        />
      )}
      {error && (
        <Text style={[styles.error, { color: colors.danger }]}>{error}</Text>
      )}
    </View>
  );
}

export function FormRow({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <View style={styles.row}>{children}</View>;
}

const styles = StyleSheet.create({
  field: {
    gap: 6,
  },
  label: {
    fontFamily: 'Geist Sans 600',
    fontSize: 10.5,
    letterSpacing: 1.05,
  },
  input: {
    fontFamily: 'Geist Sans 500',
    fontSize: TYPE_RAMP.body.fontSize,
    borderWidth: 1,
    borderRadius: RADII.sm,
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  multiline: {
    minHeight: 72,
    textAlignVertical: 'top',
  },
  error: {
    fontFamily: 'Geist Sans 400',
    fontSize: 12,
  },
  row: {
    flexDirection: 'row',
    gap: 12,
  },
});
