/**
 * Toast — top-anchored transient notification (4s default, auto-dismiss).
 *
 * Datebook: a floating surface — radius `lg`, the single `FLOAT_SHADOW`,
 * and the variant colours from `feedbackVariantColors` (info is the `float`
 * surface with a 1px `rule` ring).
 *
 * Renders a stack of toasts read from useFeedback(). Place once in
 * app/_layout.tsx near the top of the tree (inside SafeAreaProvider).
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/lib/theme';
import { useFeedback } from '@/lib/feedback';
import { feedbackVariantColors } from '@/lib/toast-colors';
import { FLOAT_SHADOW, RADII, TYPE_RAMP } from '@/lib/theme-utils';

export function ToastHost(): React.JSX.Element | null {
  const { toasts, dismissToast } = useFeedback();
  const { tokens } = useTheme();
  const insets = useSafeAreaInsets();

  if (toasts.length === 0) return null;

  return (
    <View
      // Sit below the standard TopBar (~50 px tall) so the toast never
      // overlaps the screen title. Without this offset a field-level
      // error showed up across "New show" / "Edit show" titles on the
      // add/edit form because the host was anchored at insets.top + 8,
      // which is *inside* the topbar's vertical span.
      style={[styles.host, { top: insets.top + 56 }]}
      pointerEvents="box-none"
    >
      {toasts.map((t) => {
        const variant = feedbackVariantColors(t.kind, tokens.colors);
        // Action label is rendered on the same solid background as the
        // body text, so it has to use the same foreground. For the
        // success variant that's `accentText` (dark on gold); for
        // error it's white on red; for info it's ink on a neutral
        // surface — use the gold text colour there so the action still
        // pops.
        const actionColor =
          t.kind === 'info' ? tokens.colors.accentStrong : variant.text;
        return (
          <Pressable
            key={t.id}
            onPress={() => dismissToast(t.id)}
            // Grouped, VoiceOver would read one element and never reach the
            // action.
            accessible={!t.action}
            style={[
              styles.toast,
              {
                backgroundColor: variant.background,
                borderColor: variant.border,
              },
            ]}
          >
            <Text
              numberOfLines={4}
              ellipsizeMode="tail"
              style={{
                color: variant.text,
                fontFamily: 'Figtree 500',
                fontSize: TYPE_RAMP.bodySmall.fontSize,
                lineHeight: TYPE_RAMP.bodySmall.lineHeight,
                flex: 1,
              }}
            >
              {t.text}
            </Text>
            {t.action ? (
              <Pressable
                onPress={() => {
                  t.action?.onPress();
                  dismissToast(t.id);
                }}
                // 18pt line + 13pt slop above and below = 44pt.
                hitSlop={ACTION_HIT_SLOP}
                accessibilityRole="button"
              >
                <Text
                  style={{
                    color: actionColor,
                    fontFamily: 'Figtree 700',
                    fontSize: TYPE_RAMP.bodySmall.fontSize,
                    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
                    marginLeft: 12,
                  }}
                >
                  {t.action.label}
                </Text>
              </Pressable>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const ACTION_HIT_SLOP = { top: 13, bottom: 13, left: 12, right: 12 } as const;

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 1000,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 16,
    marginBottom: 8,
    borderRadius: RADII.lg,
    borderWidth: 1,
    // Lift the toast off the page so the user reads it as floating UI
    // rather than a page element.
    ...FLOAT_SHADOW,
  },
});
