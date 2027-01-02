/**
 * The two other ways to start an Add: "Import", which opens the list of
 * sources, and "Use chat", which opens the chat. The form stays as it was.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ChevronRight,
  Import,
  MessageCircle,
  type LucideIcon,
} from '@/lib/icons';

import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';

export function AddStarters({
  onImport,
  chatOpen,
  onToggleChat,
}: {
  onImport: () => void;
  chatOpen: boolean;
  onToggleChat: () => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <Starter label="Import" Icon={Import} onPress={onImport} testID="add-import-open">
          <ChevronRight size={18} color={colors.ink} strokeWidth={2} />
        </Starter>
        <Starter
          label="Use chat"
          Icon={MessageCircle}
          open={chatOpen}
          onPress={onToggleChat}
          testID="add-chat-open"
        />
      </View>
    </View>
  );
}

function Starter({
  label,
  Icon,
  open,
  onPress,
  testID,
  children,
}: {
  label: string;
  Icon: LucideIcon;
  /** Undefined where it leads to a screen of its own. */
  open?: boolean;
  onPress: () => void;
  testID: string;
  children?: React.ReactNode;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: open }}
      aria-expanded={open}
      testID={testID}
      style={({ pressed }) => [
        styles.starter,
        { backgroundColor: pressed || open ? colors.surfaceHover : colors.surfaceRaised },
      ]}
    >
      <Icon size={20} color={colors.ink} strokeWidth={2} />
      <Text style={[styles.starterLabel, { color: colors.ink }]}>{label}</Text>
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  row: { flexDirection: 'row', gap: 10 },
  starter: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: RADII.sm,
  },
  starterLabel: { flexShrink: 1, fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize },
});
