/**
 * FormField — label + themed TextInput in a single
 * leaf component. Replaces the per-screen `Field` + `Input` helpers
 * that the add/form and show/[id]/edit screens were both defining
 * with identical typography + border treatment.
 *
 * Datebook `.fld` / `.in`: a bold label over an outlined field, radius `sm`,
 * 48pt tall. The `controlLine` outline turns `danger` for an error and
 * `accentStrong` for a chat-filled highlight.
 *
 * The `children` slot keeps the door open for screens that need a
 * custom control under the label (date picker, segmented control,
 * venue typeahead) — pass `children` instead of `value` /
 * `onChangeText` and the underlying TextInput is skipped.
 */

import React from 'react';
import { View, Text, TextInput, StyleSheet, useWindowDimensions, type TextInputProps } from 'react-native';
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
  /** A 44pt control at the input's right edge, such as DateField's calendar. */
  trailing?: React.ReactNode;
}

const StackedRow = React.createContext(false);

export function FormField({
  label,
  error,
  flex,
  children,
  multiline,
  highlighted,
  trailing,
  ...inputProps
}: FormFieldProps): React.JSX.Element {
  const { tokens } = useTheme();
  const stacked = React.useContext(StackedRow);
  const { colors } = tokens;
  return (
    <View style={[styles.field, flex !== undefined && !stacked && { flex }]}>
      <Text style={[styles.label, { color: highlighted ? colors.accentStrong : colors.ink }]}>
        {label}
      </Text>
      {children ?? (
        <View>
          <TextInput
            {...inputProps}
            multiline={multiline}
            placeholderTextColor={colors.muted}
            style={[
              styles.input,
              {
                color: colors.ink,
                borderColor: error ? colors.danger : highlighted ? colors.accentStrong : colors.controlLine,
                backgroundColor: colors.surface,
              },
              multiline && styles.multiline,
              trailing ? styles.withTrailing : null,
            ]}
          />
          {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
        </View>
      )}
      {error && (
        <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>{error}</Text>
      )}
    </View>
  );
}

/** Fields side by side, or stacked where the text is too large to fit two. */
export function FormRow({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { width, fontScale } = useWindowDimensions();
  const stacked = width / (fontScale || 1) < 340;
  return (
    <StackedRow.Provider value={stacked}>
      <View style={stacked ? styles.stack : styles.row}>{children}</View>
    </StackedRow.Provider>
  );
}

const styles = StyleSheet.create({
  field: {
    gap: 6,
  },
  label: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
  input: {
    fontFamily: 'Figtree 500',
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
  withTrailing: {
    paddingRight: 48,
  },
  trailing: {
    position: 'absolute',
    right: 2,
    top: 2,
  },
  error: {
    fontFamily: 'Figtree 400',
    fontSize: 12,
  },
  stack: { gap: 16 },
  row: {
    flexDirection: 'row',
    gap: 12,
  },
});
