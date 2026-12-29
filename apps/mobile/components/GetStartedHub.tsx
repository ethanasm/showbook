/**
 * GetStartedHub — mobile onboarding affordance for the Home tab.
 *
 * Mirrors the web hub: presents a small grid of doors that point at the
 * different ways a user can seed their library. Mobile doesn't have native
 * Gmail or Spotify import yet (those land on /integrations/[id] stubs that
 * direct users to the web app), so the doors that link there carry copy
 * acknowledging the redirect.
 *
 * Two variants:
 *   - "expanded" — replaces the Home-tab empty state for a brand-new user.
 *   - "card" — slim setup checklist above the dashboard once the user has
 *      shows; each step tracks live data (first show / first follow /
 *      home region) and the card retires itself when everything is done.
 *      Dismissible; persistence via expo-secure-store (matches the
 *      existing pattern in lib/theme.ts).
 */

import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useRouter } from 'expo-router';
import {
  ArrowRight,
  Check,
  ChevronRight,
  Circle,
  Compass,
  Mail,
  Music,
  Plus,
} from '@/lib/icons';
import { withAccess, type AccessFeature } from '@/lib/account-access';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';

const STORAGE_KEY = 'showbook.get-started.dismissed';

export function useGetStartedDismissed() {
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    SecureStore.getItemAsync(STORAGE_KEY)
      .then((v) => {
        if (!cancelled) setDismissed(v === '1');
      })
      .catch(() => {
        // SecureStore unavailable in tests / dev — treat as not dismissed.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const dismiss = useCallback(() => {
    SecureStore.setItemAsync(STORAGE_KEY, '1').catch(() => {
      // ignore — UI still flips via local state below
    });
    setDismissed(true);
  }, []);

  return { dismissed, dismiss };
}

type Variant = 'expanded' | 'card';

interface Door {
  id: string;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  primary?: boolean;
  href: string;
  /** The per-account switch this door needs, if any. */
  feature?: AccessFeature;
}

/**
 * One row of the setup checklist (card variant). Mirrors the web hub's
 * `GetStartedStep` — steps are computed by the Home tab from live
 * queries so the hub stays presentational.
 */
export interface GetStartedStep {
  id: string;
  label: string;
  done: boolean;
  href: string;
}

export function GetStartedHub({
  variant,
  onDismiss,
  steps,
  access = { gmail: false, spotify: false, appleMusic: false },
}: {
  variant: Variant;
  onDismiss?: () => void;
  /** Checklist rows for the card variant; ignored by `expanded`. */
  steps?: GetStartedStep[];
  /**
   * The account's per-user switches; ignored by `card`. A music-service
   * door is left out while the service is off, and until the caller knows.
   */
  access?: Record<AccessFeature, boolean>;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();

  const allDoors: Door[] = [
    {
      id: 'add',
      title: 'Add a show',
      subtitle: 'Log one you remember or just bought tickets to.',
      icon: <Plus size={18} color={colors.accent} />,
      primary: true,
      href: '/add',
    },
    {
      id: 'discover',
      title: 'Find in Discover',
      subtitle: 'See announcements from venues and artists you follow.',
      icon: <Compass size={18} color={colors.accentStrong} />,
      href: '/discover',
    },
    {
      id: 'gmail',
      title: 'Import from Gmail',
      subtitle: 'Scan your inbox for ticket confirmations.',
      icon: <Mail size={18} color={colors.accentStrong} />,
      href: '/integrations/gmail',
    },
    {
      id: 'spotify',
      feature: 'spotify',
      title: 'Follow your Spotify artists',
      subtitle: "Seeds Discover with their announcements — it won't add shows. Manage from the web app.",
      icon: <Music size={18} color={colors.muted} />,
      href: '/integrations/spotify',
    },
    {
      id: 'apple-music',
      feature: 'appleMusic',
      title: 'Follow your Apple Music artists',
      subtitle: "Picks from your library to seed Discover. It won't add shows.",
      icon: <Music size={18} color={colors.muted} />,
      href: '/integrations/apple-music',
    },
  ];
  const doors = withAccess(allDoors, access, (d) => d.feature ?? null);

  if (variant === 'card') {
    const checklist = steps ?? [];
    const doneCount = checklist.filter((s) => s.done).length;
    return (
      <View testID="get-started-card" style={[styles.card, { backgroundColor: colors.surface }]}>
        <View style={styles.cardHeader}>
          <View style={styles.cardHeaderLeft}>
            <Text accessibilityRole="header" style={[styles.cardTitle, { color: colors.ink }]}>
              Get started
            </Text>
            {checklist.length > 0 ? (
              <Text
                testID="get-started-progress"
                style={[styles.cardProgress, { color: colors.muted }]}
              >
                {doneCount} of {checklist.length}
              </Text>
            ) : null}
          </View>
          {onDismiss ? (
            <Pressable
              onPress={onDismiss}
              hitSlop={{ top: 4, bottom: 4 }}
              accessibilityRole="button"
              accessibilityLabel="Dismiss get started"
              style={({ pressed }) => [
                styles.dismiss,
                { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
              ]}
            >
              <Text style={[styles.dismissText, { color: colors.ink }]}>Dismiss</Text>
            </Pressable>
          ) : null}
        </View>
        <View style={styles.cardSteps}>
          {checklist.map((s) =>
            s.done ? (
              <View key={s.id} testID={`get-started-step-${s.id}`} style={styles.cardStep}>
                <View style={[styles.stepMark, { backgroundColor: colors.positive }]}>
                  <Check size={12} color={colors.bg} strokeWidth={3} />
                </View>
                <Text numberOfLines={1} style={[styles.cardStepLabel, { color: colors.muted }]}>
                  {s.label}
                </Text>
              </View>
            ) : (
              <Pressable
                key={s.id}
                testID={`get-started-step-${s.id}`}
                onPress={() => router.push(s.href)}
                accessibilityRole="button"
                accessibilityLabel={s.label}
                style={({ pressed }) => [styles.cardStep, pressed && styles.pressed]}
              >
                <Circle size={20} color={colors.faint} strokeWidth={2} />
                <Text numberOfLines={1} style={[styles.cardStepLabel, styles.todo, { color: colors.ink }]}>
                  {s.label}
                </Text>
                <ChevronRight size={16} color={colors.muted} strokeWidth={2} />
              </Pressable>
            ),
          )}
        </View>
      </View>
    );
  }

  return (
    <View testID="get-started-hub" style={styles.expandedContainer}>
      <View style={styles.expandedInner}>
        <View style={styles.expandedHeader}>
          <Text style={[styles.eyebrow, { color: colors.muted }]}>Get started</Text>
          <Text accessibilityRole="header" style={[styles.expandedTitle, { color: colors.ink }]}>
            Build your showbook
          </Text>
          <Text style={[styles.expandedSubtitle, { color: colors.muted }]}>
            Pick a door. You can always come back to add more later.
          </Text>
        </View>
        <View style={styles.doorsGrid}>
          {doors.map((d) => (
            <Pressable
              key={d.id}
              testID={`get-started-door-${d.id}`}
              onPress={() => router.push(d.href)}
              style={({ pressed }) => [
                styles.door,
                { backgroundColor: d.primary ? colors.accent : colors.surface },
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={d.title}
            >
              <View
                style={[
                  styles.doorIcon,
                  { backgroundColor: d.primary ? colors.accentText : colors.surfaceRaised },
                ]}
              >
                {d.icon}
              </View>
              <View style={styles.doorText}>
                <Text
                  style={[styles.doorTitle, { color: d.primary ? colors.accentText : colors.ink }]}
                  numberOfLines={1}
                >
                  {d.title}
                </Text>
                <Text
                  style={[
                    styles.doorSubtitle,
                    { color: d.primary ? colors.accentText : colors.muted },
                  ]}
                >
                  {d.subtitle}
                </Text>
              </View>
              <ArrowRight size={16} color={d.primary ? colors.accentText : colors.muted} />
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  expandedContainer: {
    flex: 1,
    paddingVertical: 24,
    justifyContent: 'center',
  },
  expandedInner: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    gap: 24,
  },
  expandedHeader: {
    gap: 6,
  },
  eyebrow: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
    lineHeight: 19,
  },
  expandedTitle: {
    fontFamily: TYPE_RAMP.screenTitle.fontFamily,
    fontSize: TYPE_RAMP.screenTitle.fontSize,
    lineHeight: TYPE_RAMP.screenTitle.lineHeight,
    letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.035,
  },
  expandedSubtitle: {
    fontFamily: 'Figtree 400',
    fontSize: 14,
    lineHeight: 20,
  },
  doorsGrid: {
    gap: 8,
  },
  door: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 72,
    borderRadius: RADII.md,
    paddingVertical: 14,
    paddingLeft: 14,
    paddingRight: 16,
  },
  doorIcon: {
    width: 40,
    height: 40,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  doorText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  doorTitle: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
    lineHeight: 21,
  },
  doorSubtitle: {
    fontFamily: 'Figtree 400',
    fontSize: 13,
    lineHeight: 18,
  },
  pressed: {
    opacity: 0.75,
  },
  card: {
    borderRadius: RADII.lg,
    paddingVertical: 14,
    paddingHorizontal: 18,
    gap: 4,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    flexShrink: 1,
  },
  cardTitle: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
    lineHeight: 21,
  },
  cardProgress: {
    fontFamily: 'Figtree 500',
    fontSize: 14,
    lineHeight: 19,
    fontVariant: ['tabular-nums'],
  },
  dismiss: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissText: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
    lineHeight: 18,
  },
  cardSteps: {
    gap: 0,
  },
  cardStep: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 44,
  },
  stepMark: {
    width: 20,
    height: 20,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardStepLabel: {
    flex: 1,
    fontFamily: 'Figtree 400',
    fontSize: 14,
    lineHeight: 19,
  },
  todo: {
    fontFamily: 'Figtree 600',
  },
});
