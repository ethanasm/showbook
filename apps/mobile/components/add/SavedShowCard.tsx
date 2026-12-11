/**
 * Confirmation card shown at the top of the Add tab after a save:
 * the recap, an "Open show" link, and follow chips.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Check, ChevronRight, Plus, X } from 'lucide-react-native';

import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import type { FollowChip, SavedShowConfirmation } from './useSavedShowConfirmation';

export interface SavedShowCardProps {
  confirmation: SavedShowConfirmation;
  chips: FollowChip[];
  onOpen: () => void;
  onFollow: (chip: FollowChip) => void;
  onDismiss: () => void;
}

export function SavedShowCard({
  confirmation,
  chips,
  onOpen,
  onFollow,
  onDismiss,
}: SavedShowCardProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View
      style={[styles.card, { borderColor: colors.rule, backgroundColor: colors.surface }]}
      testID="add-saved-confirmation"
    >
      <View style={[styles.icon, { backgroundColor: colors.accentFaded }]}>
        <Check size={14} color={colors.accentStrong} strokeWidth={2.6} />
      </View>
      <View style={styles.body}>
        <Text style={[styles.text, { color: colors.ink }]}>{confirmation.message}</Text>
        <Pressable
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel="Open the show I just added"
          style={({ pressed }) => [styles.action, pressed && { opacity: 0.7 }]}
        >
          <Text style={[styles.actionText, { color: colors.accentStrong }]}>Open show</Text>
          <ChevronRight size={12} color={colors.accentStrong} strokeWidth={2.4} />
        </Pressable>
        {chips.length > 0 ? (
          <View style={styles.followSeed}>
            <Text style={[styles.followHint, { color: colors.muted }]}>
              Catch the next one — announcements land in Discover.
            </Text>
            <View style={styles.chips}>
              {chips.map((chip) => {
                const label = chip.state === 'done' ? `Following ${chip.name}` : `Follow ${chip.name}`;
                return (
                  <Pressable
                    key={chip.type}
                    onPress={() => onFollow(chip)}
                    disabled={chip.state !== 'idle'}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    testID={`follow-seed-${chip.type}`}
                    style={({ pressed }) => [
                      styles.chip,
                      {
                        borderColor: chip.state === 'done' ? colors.accentStrong : colors.rule,
                        opacity: chip.state === 'pending' ? 0.5 : pressed ? 0.7 : 1,
                      },
                    ]}
                  >
                    {chip.state === 'done' ? (
                      <Check size={12} color={colors.accentStrong} strokeWidth={2.6} />
                    ) : (
                      <Plus size={12} color={colors.ink} strokeWidth={2.4} />
                    )}
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.chipLabel,
                        { color: chip.state === 'done' ? colors.accentStrong : colors.ink },
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
      </View>
      <Pressable
        onPress={onDismiss}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Dismiss"
        style={({ pressed }) => [styles.dismiss, pressed && { opacity: 0.6 }]}
      >
        <X size={14} color={colors.faint} strokeWidth={2} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: RADII.lg,
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  icon: {
    width: 28,
    height: 28,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  body: { flex: 1, minWidth: 0, gap: 8 },
  text: { fontFamily: 'Geist Sans', fontSize: 14, lineHeight: 19 },
  action: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 2 },
  actionText: { fontFamily: 'Geist Sans 600', fontSize: 12, letterSpacing: 0.3 },
  dismiss: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  followSeed: { gap: 8, marginTop: 2 },
  followHint: { fontFamily: 'Geist Sans', fontSize: 12, lineHeight: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderWidth: 1,
    borderRadius: RADII.pill,
    maxWidth: 240,
  },
  chipLabel: { fontFamily: 'Geist Sans 600', fontSize: 12, flexShrink: 1 },
});
