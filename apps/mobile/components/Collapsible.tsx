/**
 * Minimal expand/collapse section used for the "More details"
 * slot on the add/edit show form. Animates open via LayoutAnimation
 * on iOS/Android — on web it's a static measure swap, which the
 * react-native-web shim handles fine.
 */

import React from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  LayoutAnimation,
  Platform,
  UIManager,
} from 'react-native';
import { ChevronDown, ChevronRight } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';

// Android requires opting-in to LayoutAnimation at process start.
if (
  Platform.OS === 'android' &&
  UIManager.setLayoutAnimationEnabledExperimental
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

export interface CollapsibleProps {
  label: string;
  defaultExpanded?: boolean;
  /**
   * Opens the section when it turns true (it never closes it), so a
   * field filled from elsewhere, like the Add chat's seat, is visible.
   */
  revealWhen?: boolean;
  /** No block of its own, for a section already inside a card. */
  flush?: boolean;
  children: React.ReactNode;
  testID?: string;
}

export function Collapsible({
  label,
  defaultExpanded = false,
  revealWhen = false,
  flush = false,
  children,
  testID,
}: CollapsibleProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const [expanded, setExpanded] = React.useState(defaultExpanded || revealWhen);
  React.useEffect(() => {
    if (revealWhen) setExpanded(true);
  }, [revealWhen]);

  const toggle = React.useCallback(() => {
    if (Platform.OS !== 'web') {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }
    setExpanded((v) => !v);
  }, []);

  const Chevron = expanded ? ChevronDown : ChevronRight;

  return (
    <View
      style={flush ? undefined : [styles.wrap, { backgroundColor: colors.surface }]}
      testID={testID}
    >
      <Pressable
        onPress={toggle}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        accessibilityLabel={label}
        style={({ pressed }) => [styles.header, pressed && { opacity: 0.7 }]}
      >
        <Text style={[styles.label, { color: colors.ink }]}>{label}</Text>
        <Chevron size={18} color={colors.muted} strokeWidth={2} />
      </Pressable>
      {expanded ? <View style={styles.body}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Datebook: a filled `surface` block (the mockup's open <details>).
  wrap: {
    borderRadius: RADII.md,
    paddingHorizontal: 14,
    paddingBottom: 4,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 48,
  },
  label: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.body.fontSize,
  },
  body: {
    gap: 16,
    paddingBottom: 12,
  },
});
