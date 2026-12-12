/**
 * Confirmation card shown at the top of the Add tab after a save:
 * the recap, an "Open show" link, and follow chips.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Check, ChevronRight, Plus, X } from 'lucide-react-native';

import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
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
      style={[styles.card, { backgroundColor: colors.surface }]}
      testID="add-saved-confirmation"
    >
      <View style={[styles.icon, { backgroundColor: colors.accent }]}>
        <Check size={16} color={colors.accentText} strokeWidth={2.6} />
      </View>
      <View style={styles.body}>
        <Text style={[styles.text, { color: colors.ink }]}>{confirmation.message}</Text>
        <Pressable
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel="Open the show I just added"
          style={({ pressed }) => [
            styles.action,
            { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
          ]}
        >
          <Text style={[styles.actionText, { color: colors.ink }]}>Open show</Text>
          <ChevronRight size={16} color={colors.ink} strokeWidth={2.2} />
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
                        backgroundColor:
                          chip.state === 'done'
                            ? colors.ink
                            : pressed
                              ? colors.surfaceHover
                              : colors.surfaceRaised,
                        opacity: chip.state === 'pending' ? 0.5 : 1,
                      },
                    ]}
                  >
                    {chip.state === 'done' ? (
                      <Check size={14} color={colors.bg} strokeWidth={2.6} />
                    ) : (
                      <Plus size={14} color={colors.ink} strokeWidth={2.4} />
                    )}
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.chipLabel,
                        { color: chip.state === 'done' ? colors.bg : colors.ink },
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
        accessibilityRole="button"
        accessibilityLabel="Dismiss"
        style={({ pressed }) => [
          styles.dismiss,
          pressed && { backgroundColor: colors.surfaceHover },
        ]}
      >
        <X size={18} color={colors.muted} strokeWidth={2} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // Datebook card: filled surface, no outline.
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderRadius: RADII.lg,
    paddingVertical: 16,
    paddingLeft: 16,
    paddingRight: 6,
  },
  icon: {
    width: 32,
    height: 32,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flex: 1, minWidth: 0, gap: 10 },
  text: { fontFamily: 'Geist Sans 500', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 21 },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    minHeight: 36,
    paddingLeft: 14,
    paddingRight: 10,
    borderRadius: RADII.pill,
  },
  actionText: { fontFamily: 'Geist Sans 700', fontSize: 14 },
  dismiss: {
    width: 44,
    height: 44,
    marginTop: -8,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  followSeed: { gap: 8 },
  followHint: { fontFamily: 'Geist Sans 400', fontSize: 13, lineHeight: 18 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: RADII.pill,
    maxWidth: 260,
  },
  chipLabel: { fontFamily: 'Geist Sans 600', fontSize: 13, flexShrink: 1 },
});
