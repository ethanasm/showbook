/**
 * Action sheet for one followed venue, artist or region on Discover, opened
 * from its row in a filter menu or the tablet Following panel. Offers
 * "Unfollow / Remove", and "Rename venue" (opens `RenameVenueSheet`) for a
 * venue.
 *
 * Callback-driven like `UpcomingAnnouncementActionSheet`: the parent
 * owns the optimistic mutation + cache invalidation; this component only
 * renders the menu and dismisses itself before firing.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { MapPin, Pencil, Trash2, Users } from '@/lib/icons';

import { Sheet } from '../Sheet';
import { useTheme } from '@/lib/theme';
import { hapticSelection } from '@/lib/haptics';
import type { AddDiscoverTab } from './AddToDiscoverSheet';

const COPY: Record<
  AddDiscoverTab,
  { action: string; icon: (color: string) => React.ReactNode }
> = {
  venues: {
    action: 'Unfollow venue',
    icon: (color) => <MapPin size={20} color={color} strokeWidth={2} />,
  },
  artists: {
    action: 'Unfollow artist',
    icon: (color) => <Users size={20} color={color} strokeWidth={2} />,
  },
  regions: {
    action: 'Remove region',
    icon: (color) => <Trash2 size={20} color={color} strokeWidth={2} />,
  },
};

export function UnfollowChipSheet({
  open,
  onClose,
  tab,
  name,
  onConfirm,
  canRename = false,
  onRename,
}: {
  open: boolean;
  onClose: () => void;
  tab: AddDiscoverTab;
  /** Display name of the entry, shown in the sheet header. */
  name: string | null;
  onConfirm: () => void;
  /** Venues can be renamed (per-user alias via `venues.rename`). */
  canRename?: boolean;
  /** Invoked when the "Rename venue" row is tapped. The sheet dismisses
   *  itself first so the rename sheet animates in cleanly. */
  onRename?: () => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const copy = COPY[tab];

  const handleConfirm = (): void => {
    void hapticSelection();
    onClose();
    onConfirm();
  };

  // iOS can't present the rename sheet while this one is still up, so hold
  // it until this one has gone. The callback is kept from the tap: by then
  // the parent has cleared the entry it was about.
  const afterClose = React.useRef<(() => void) | null>(null);
  const handleRename = (): void => {
    void hapticSelection();
    afterClose.current = onRename ?? null;
    onClose();
  };

  // The sheet fits its rows (`fit`); this is only the first-frame estimate
  // (8 top padding, a 27pt name line, 52pt rows).
  const rowCount = (canRename ? 1 : 0) + 1;
  const estimatedBodyHeight = 8 + (name ? 27 : 0) + rowCount * 52;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      onClosed={() => {
        const next = afterClose.current;
        afterClose.current = null;
        next?.();
      }}
      fit
      estimatedContentHeight={estimatedBodyHeight}
      bodyStyle={styles.body}
      bodyTestID="discover-chip-sheet-body"
    >
      {name ? (
        <Text style={[styles.title, { color: colors.muted }]} numberOfLines={1}>
          {name}
        </Text>
      ) : null}
      {canRename ? (
        <Pressable
          onPress={handleRename}
          style={({ pressed }) => [
            styles.row,
            { borderBottomColor: colors.rule },
            pressed && { backgroundColor: colors.surface },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Rename venue"
          testID="discover-chip-rename"
        >
          <View style={styles.iconSlot}>
            <Pencil size={20} color={colors.ink} strokeWidth={2} />
          </View>
          <Text style={[styles.label, { color: colors.ink }]}>Rename venue</Text>
        </Pressable>
      ) : null}
      <Pressable
        onPress={handleConfirm}
        style={({ pressed }) => [
          styles.row,
          { borderBottomColor: colors.rule },
          pressed && { backgroundColor: colors.surface },
        ]}
        accessibilityRole="button"
        accessibilityLabel={copy.action}
        testID="discover-chip-unfollow"
      >
        <View style={styles.iconSlot}>{copy.icon(colors.danger)}</View>
        <Text style={[styles.label, { color: colors.danger }]}>
          {copy.action}
        </Text>
      </Pressable>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  title: {
    fontFamily: 'Figtree 600',
    fontSize: 11,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    paddingHorizontal: 12,
    paddingBottom: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconSlot: {
    width: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontFamily: 'Figtree 500',
    fontSize: 15,
  },
});
