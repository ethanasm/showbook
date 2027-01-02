/**
 * The setup steps under Home's lists, until every one is done or it is
 * dismissed. Dismissal is kept on the phone. Mirrors the website's card.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useRouter } from 'expo-router';
import { Check, ChevronRight, Circle } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';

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

/** One setup step; Home works out which are done from live data. */
export interface GetStartedStep {
  id: string;
  label: string;
  done: boolean;
  href: string;
}

export function GetStartedCard({
  steps,
  onDismiss,
}: {
  steps: GetStartedStep[];
  onDismiss: () => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const router = useRouter();
  const done = steps.filter((step) => step.done).length;
  return (
    <View testID="get-started-card" style={[styles.card, { backgroundColor: colors.surface }]}>
      <View style={styles.cardHeader}>
        <View style={styles.cardHeaderLeft}>
          <Text accessibilityRole="header" style={[styles.cardTitle, { color: colors.ink }]}>
            Get started
          </Text>
          <Text testID="get-started-progress" style={[styles.cardProgress, { color: colors.muted }]}>
            {done} of {steps.length}
          </Text>
        </View>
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
      </View>
      <View style={styles.cardSteps}>
        {steps.map((s) =>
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

const styles = StyleSheet.create({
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
