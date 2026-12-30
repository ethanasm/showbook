/**
 * Shared layout for the first-run steps (Datebook, `C-Mobile-Region`).
 *
 * Top: a segmented progress bar (one segment per step, `ink` once reached)
 *   and a Skip text button with a 44pt target.
 * Body (scrolls): the gold "Step n of m" label, a Figtree 800 title, the
 *   `muted` body, then the step's illustration card and optional footer.
 * Bottom: the yellow primary pill and an optional text secondary.
 *
 * Phone fills the window; medium and tablet centre the whole step in a
 * 480pt column.
 */

import React from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MapPin } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { progressSegments } from '@/lib/system-states';
import { Button, ContentColumn } from '../../../components/design-system';

export interface FirstRunStepProps {
  step: number; // 1-based step index among `total`
  total: number;
  /** "Step 2 of 4" — see `firstRunStepLabel`. */
  eyebrow: string;
  title: string;
  body: string;
  /** Icon drawn in a tile when no `illustration` is given. */
  icon?: React.ReactNode;
  iconBg?: string;
  /** The step's visual, usually a filled `surface` card. */
  illustration?: React.ReactNode;
  /** Optional content below the illustration (e.g. a disclaimer). */
  footer?: React.ReactNode;
  primaryLabel: string;
  onPrimary: () => void;
  /** Grey the primary until there is something to confirm. */
  primaryDisabled?: boolean;
  /** Omit for no secondary button (the top Skip still advances). */
  secondaryLabel?: string;
  onSecondary?: () => void;
  /** Skip, the top-bar action. */
  onSkip: () => void;
  /** Lock the buttons while an OS prompt or a save is in flight. */
  pending?: boolean;
}

export function FirstRunStep({
  step,
  total,
  eyebrow,
  title,
  body,
  icon,
  iconBg,
  illustration,
  footer,
  primaryLabel,
  onPrimary,
  primaryDisabled = false,
  secondaryLabel,
  onSecondary,
  onSkip,
  pending = false,
}: FirstRunStepProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.bg }]} edges={['top', 'bottom']}>
      <ContentColumn kind="narrow" fill>
        <View style={styles.topBar}>
          <View
            style={styles.progressRow}
            accessibilityRole="progressbar"
            accessibilityLabel={eyebrow}
            accessibilityValue={{ min: 0, max: total, now: step }}
          >
            {progressSegments(step, total).map((seg, i) => (
              <View
                key={i}
                style={[
                  styles.progressSegment,
                  { backgroundColor: seg === 'done' ? colors.ink : colors.rule },
                ]}
              />
            ))}
          </View>
          <Pressable
            onPress={onSkip}
            disabled={pending}
            accessibilityRole="button"
            style={({ pressed }) => [styles.skip, pressed && styles.pressed]}
          >
            <Text style={[styles.skipText, { color: colors.muted }]}>Skip</Text>
          </Pressable>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Text style={[styles.eyebrow, { color: colors.accentStrong }]}>{eyebrow}</Text>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
            {title}
          </Text>
          <Text style={[styles.body, { color: colors.muted }]}>{body}</Text>
          <View style={styles.visual}>
            {illustration ?? (
              <View style={[styles.iconTile, { backgroundColor: iconBg ?? colors.accentFaded }]}>
                {icon}
              </View>
            )}
          </View>
          {footer}
        </ScrollView>

        <View style={styles.bottomBar}>
          <Button
            label={primaryLabel}
            onPress={onPrimary}
            size="lg"
            fullWidth
            loading={pending}
            disabled={primaryDisabled}
          />
          {secondaryLabel && onSecondary ? (
            <Pressable
              onPress={onSecondary}
              disabled={pending}
              accessibilityRole="button"
              style={({ pressed }) => [styles.secondary, (pressed || pending) && styles.pressed]}
            >
              <Text style={[styles.secondaryLabel, { color: colors.ink }]}>{secondaryLabel}</Text>
            </Pressable>
          ) : null}
        </View>
      </ContentColumn>
    </SafeAreaView>
  );
}

/** A filled `surface` card, the container for each step's visual. */
export function StepCard({
  children,
  padded = true,
}: {
  children: React.ReactNode;
  padded?: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  return (
    <View
      style={[
        styles.card,
        padded && styles.cardPadded,
        { backgroundColor: tokens.colors.surface },
      ]}
    >
      {children}
    </View>
  );
}

/**
 * The stylised map header shared by the location and region steps: roads
 * in `bg` over `surfaceRaised`, a gold radius ring and an `ink` pin.
 */
export function MapIllustration({ height = 170 }: { height?: number }): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View
      style={[styles.map, { height, backgroundColor: colors.surfaceRaised }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[styles.roadH, { backgroundColor: colors.bg }]} />
      <View style={[styles.roadV, { backgroundColor: colors.bg }]} />
      <View
        style={[
          styles.ring,
          { backgroundColor: colors.accentFaded, borderColor: colors.accent },
        ]}
      />
      <View style={[styles.pin, { backgroundColor: colors.ink }]}>
        <MapPin size={18} color={colors.bg} strokeWidth={2} />
      </View>
    </View>
  );
}

const RING = 200;
const PIN = 36;

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    minHeight: 44,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  progressRow: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
  },
  progressSegment: {
    flex: 1,
    height: 5,
    borderRadius: RADII.pill,
  },
  skip: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipText: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.body.fontSize,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 24,
    gap: 14,
  },
  eyebrow: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
    lineHeight: 18,
  },
  title: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: TYPE_RAMP.heroTitle.fontSize,
    lineHeight: TYPE_RAMP.heroTitle.lineHeight,
    letterSpacing: TYPE_RAMP.heroTitle.fontSize * -0.04,
  },
  body: {
    fontFamily: 'Figtree 400',
    fontSize: 16,
    lineHeight: 23,
  },
  visual: {
    marginTop: 6,
  },
  iconTile: {
    width: 68,
    height: 68,
    borderRadius: RADII.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomBar: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
    gap: 6,
  },
  secondary: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryLabel: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
  },
  pressed: {
    opacity: 0.6,
  },
  card: {
    borderRadius: RADII.lg,
    overflow: 'hidden',
  },
  cardPadded: {
    padding: 16,
    gap: 12,
  },
  map: {
    position: 'relative',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Both roads stay inside the card's width once rotated: the size-class
  // audit measures clipped children too, so nothing may poke past the edge.
  roadH: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '58%',
    height: 10,
    transform: [{ rotate: '-8deg' }],
  },
  roadV: {
    position: 'absolute',
    left: '40%',
    top: '-20%',
    height: '140%',
    width: 8,
    transform: [{ rotate: '14deg' }],
  },
  ring: {
    position: 'absolute',
    width: RING,
    height: RING,
    borderRadius: RADII.pill,
    borderWidth: 2,
  },
  pin: {
    width: PIN,
    height: PIN,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
