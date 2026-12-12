/**
 * First-run step 1 — push notifications permission.
 *
 * Shows a pre-explanation screen, then on Continue triggers the OS permission
 * prompt via expo-notifications. Whether the user grants or denies, we
 * advance to the next step (we re-prompt later from Settings if they denied).
 *
 * Step number / total and the next route come from `useFirstRunFlow`, which
 * drops the region / gmail screens when the user already has regions / shows.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import * as Notifications from 'expo-notifications';
import { Bell, Check } from 'lucide-react-native';
import { FirstRunStep, StepCard } from './_components';
import { firstRunStepLabel } from '@/lib/system-states';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { useFirstRunFlow } from '@/lib/useFirstRunFlow';

const TAGS = ['On-sale alerts', 'Tour announcements', 'Doors at 7'];

export default function FirstRunNotifications(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { position, goNext } = useFirstRunFlow();
  const pos = position('notifications');
  const [pending, setPending] = React.useState(false);

  const advance = React.useCallback(() => {
    goNext('notifications');
  }, [goNext]);

  const onPrimary = React.useCallback(async () => {
    if (pending) return;
    setPending(true);
    try {
      await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: true, allowSound: true },
      });
    } catch {
      // OS prompt failed — still advance so the user isn't stuck.
    } finally {
      setPending(false);
      advance();
    }
  }, [advance, pending]);

  return (
    <FirstRunStep
      step={pos.step}
      total={pos.total}
      eyebrow={firstRunStepLabel(pos.step, pos.total)}
      title="Don't miss the on-sale."
      body="Showbook pings you the moment a watched artist announces tour dates or tickets drop. Nothing else — no marketing, no daily digests."
      illustration={
        <StepCard>
          <View style={styles.cardHead}>
            <View style={[styles.bellTile, { backgroundColor: colors.accent }]}>
              <Bell size={20} color={colors.accentText} strokeWidth={2} />
            </View>
            <Text style={[styles.cardTitle, { color: colors.ink }]}>What we&apos;ll send</Text>
          </View>
          {TAGS.map((tag) => (
            <View key={tag} style={[styles.tagRow, { borderTopColor: colors.rule }]}>
              <Check size={18} color={colors.positive} strokeWidth={2.4} />
              <Text style={[styles.tagText, { color: colors.ink }]}>{tag}</Text>
            </View>
          ))}
        </StepCard>
      }
      primaryLabel="Turn on notifications"
      onPrimary={onPrimary}
      secondaryLabel="Maybe later"
      onSecondary={advance}
      onSkip={advance}
      pending={pending}
    />
  );
}

const styles = StyleSheet.create({
  cardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  bellTile: {
    width: 40,
    height: 40,
    borderRadius: RADII.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontFamily: 'Geist Sans 700',
    fontSize: 16,
  },
  tagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 44,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  tagText: {
    fontFamily: 'Geist Sans 600',
    fontSize: TYPE_RAMP.body.fontSize,
  },
});
