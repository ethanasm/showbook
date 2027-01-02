/**
 * The two other ways to start an Add: "Import", which opens its sources
 * underneath, and "Use chat", which opens the chat. The form stays as it was.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Import,
  MessageCircle,
  type LucideIcon,
} from '@/lib/icons';

import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';

export interface ImportSource {
  key: string;
  label: string;
  hint: string;
  Icon: LucideIcon;
  onPress: () => void;
  testID: string;
}

export function AddStarters({
  sources,
  importOpen,
  onToggleImport,
  chatOpen,
  onToggleChat,
}: {
  sources: ImportSource[];
  importOpen: boolean;
  onToggleImport: () => void;
  chatOpen: boolean;
  onToggleChat: () => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const Chevron = importOpen ? ChevronUp : ChevronDown;
  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <Starter label="Import" Icon={Import} open={importOpen} onPress={onToggleImport} testID="add-import-toggle">
          <Chevron size={18} color={colors.ink} strokeWidth={2} />
        </Starter>
        <Starter
          label="Use chat"
          Icon={MessageCircle}
          open={chatOpen}
          onPress={onToggleChat}
          testID="add-chat-open"
        />
      </View>
      {importOpen ? (
        <View style={[styles.panel, { backgroundColor: colors.surface }]} testID="add-import">
          {sources.map(({ key, label, hint, Icon, onPress, testID }) => (
            <Pressable
              key={key}
              onPress={onPress}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityHint={hint}
              testID={testID}
              style={({ pressed }) => [
                styles.source,
                { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
              ]}
            >
              <View style={[styles.sourceIcon, { backgroundColor: colors.bg }]}>
                <Icon size={18} color={colors.ink} strokeWidth={1.8} />
              </View>
              <View style={styles.sourceText}>
                <Text style={[styles.sourceLabel, { color: colors.ink }]}>{label}</Text>
                <Text style={[styles.sourceHint, { color: colors.muted }]}>{hint}</Text>
              </View>
              <ChevronRight size={18} color={colors.muted} strokeWidth={2} />
            </Pressable>
          ))}
        </View>
      ) : null}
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
  open: boolean;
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
  panel: { gap: 8, padding: 10, borderRadius: RADII.md },
  source: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: RADII.sm,
  },
  sourceIcon: {
    width: 40,
    height: 40,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sourceText: { flex: 1, minWidth: 0 },
  sourceLabel: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize },
  sourceHint: { fontFamily: 'Figtree 400', fontSize: TYPE_RAMP.bodySmall.fontSize },
});
