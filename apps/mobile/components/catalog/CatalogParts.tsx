/**
 * Shared Datebook pieces for the catalog screens (Venues, Artists, Songs,
 * Search): the round back button, the list-screen header, section
 * headings with a count, the "…, Following" row subtitle, the hero banner
 * and the hero action pill. Built from theme tokens only.
 */

import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { ChevronLeft } from '@/lib/icons';
import { useTheme, type Kind } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { hapticSelection } from '@/lib/haptics';
import { DETAIL_SINGLE_COLUMN_MAX, type RowSubtitle } from '@/lib/catalog-display';
import type { PhotoCredit as Credit } from '@showbook/shared';
import { RemoteImage } from '../design-system/RemoteImage';
import { PhotoCredit } from './PhotoCredit';

export const ROUND_BUTTON_SIZE = 44;

/** The 44pt round back button that sits above a catalog title or on a banner. */
export function BackPill({
  onPress,
  accessibilityLabel = 'Back',
  onBanner = false,
  testID,
}: {
  onPress: () => void;
  accessibilityLabel?: string;
  /** On a hero banner the disc uses the floating surface so it reads on any photo. */
  onBanner?: boolean;
  testID?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      style={({ pressed }) => [
        styles.round,
        { backgroundColor: onBanner ? colors.float : colors.surfaceRaised },
        pressed && { backgroundColor: colors.surfaceHover },
      ]}
    >
      <ChevronLeft size={22} color={colors.ink} strokeWidth={2.2} />
    </Pressable>
  );
}

/** Back button, title and blurb at the top of the Venues and Artists lists. */
export function CatalogListHeader({
  title,
  blurb,
  onBack,
}: {
  title: string;
  blurb: string;
  onBack: () => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View style={styles.listHeader}>
      <BackPill onPress={onBack} />
      <Text accessibilityRole="header" style={[styles.screenTitle, { color: colors.ink }]}>
        {title}
      </Text>
      <Text style={[styles.blurb, { color: colors.muted }]}>{blurb}</Text>
    </View>
  );
}

/** "Upcoming 6": a section heading with a muted count. */
export function CatalogSection({
  title,
  count,
  children,
  style,
  testID,
}: {
  title: string;
  count?: number;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <View style={[styles.section, style]} testID={testID}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.ink }]}>
        {title}
        {count !== undefined && count > 0 ? (
          <Text style={{ color: colors.muted, fontFamily: 'Figtree 500' }}> {count}</Text>
        ) : null}
      </Text>
      {children}
    </View>
  );
}

/** A row's second line with the "Following" emphasis appended. */
export function SubtitleLine({
  subtitle,
  numberOfLines = 1,
}: {
  subtitle: RowSubtitle;
  numberOfLines?: number;
}): React.JSX.Element | null {
  const { tokens } = useTheme();
  const { colors } = tokens;
  if (!subtitle.text && !subtitle.following) return null;
  return (
    <Text style={[styles.rowSub, { color: colors.muted }]} numberOfLines={numberOfLines}>
      {subtitle.text}
      {subtitle.following ? (
        <Text style={{ color: colors.positive, fontFamily: 'Figtree 700' }}>
          {subtitle.text ? ', Following' : 'Following'}
        </Text>
      ) : null}
    </Text>
  );
}

/**
 * Detail hero image: the photo when there is one, otherwise a flat kind
 * tint (as drawn). `variant="banner"` spans the width at a fixed height;
 * `variant="tile"` is a square for the two-column header.
 */
export function HeroImage({
  uri,
  headers,
  name,
  kind = 'concert',
  variant,
  accessibilityLabel,
  credit,
  onLoaded,
  children,
}: {
  uri: string | null | undefined;
  headers?: Record<string, string>;
  name: string;
  kind?: Kind;
  variant: 'banner' | 'tile';
  accessibilityLabel: string;
  /** Printed under the photo while the photo shows. */
  credit?: Credit | null;
  onLoaded?: () => void;
  children?: React.ReactNode;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const [failedUri, setFailedUri] = React.useState<string | null>(null);
  const [width, setWidth] = React.useState(0);
  const height = variant === 'banner' ? BANNER_HEIGHT : TILE_SIZE;
  const onLayout = (e: LayoutChangeEvent): void => setWidth(Math.round(e.nativeEvent.layout.width));
  const image = (
    <View
      onLayout={onLayout}
      style={[
        variant === 'banner' ? styles.banner : styles.tile,
        { backgroundColor: tokens.kindTint(kind) },
      ]}
    >
      {uri && width > 0 ? (
        <RemoteImage
          uri={uri}
          headers={headers}
          name={name}
          kind={kind}
          size="custom"
          width={width}
          height={height}
          accessibilityLabel={accessibilityLabel}
          onFailed={() => setFailedUri(uri)}
          onLoaded={onLoaded}
        />
      ) : (
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={accessibilityLabel}
          style={StyleSheet.absoluteFill}
        />
      )}
      {children}
    </View>
  );
  if (credit === undefined) return image;
  // The wrapper stays when the credit comes or goes: changing it would mount
  // the photo again, and every request for a venue photo costs money.
  return (
    <View style={variant === 'tile' ? styles.creditedTile : undefined}>
      {image}
      {credit && uri && failedUri !== uri ? (
        <View style={variant === 'banner' ? styles.bannerCredit : undefined}>
          <PhotoCredit credit={credit} />
        </View>
      ) : null}
    </View>
  );
}

export const BANNER_HEIGHT = 220;
export const TILE_SIZE = 168;

/**
 * A 44pt hero action pill: `ink` (the Following state), `accent` (Follow)
 * or `soft` (secondary links).
 */
export function HeroPill({
  label,
  onPress,
  tone,
  icon,
  accessibilityLabel,
  testID,
  disabled,
  flex,
}: {
  label: string;
  onPress: () => void;
  tone: 'ink' | 'accent' | 'soft';
  icon?: React.ReactNode;
  accessibilityLabel?: string;
  testID?: string;
  disabled?: boolean;
  /** Share the row's width with sibling pills (phone layout). */
  flex?: boolean;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const bg = tone === 'ink' ? colors.ink : tone === 'accent' ? colors.accent : colors.surfaceRaised;
  const fg = tone === 'ink' ? colors.bg : tone === 'accent' ? colors.accentText : colors.ink;
  return (
    <Pressable
      onPress={() => {
        void hapticSelection();
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={disabled ? { disabled: true } : undefined}
      testID={testID}
      style={({ pressed }) => [
        styles.pill,
        flex && styles.pillFlex,
        { backgroundColor: bg },
        (pressed || disabled) && { opacity: 0.75 },
      ]}
    >
      {icon}
      <Text style={[styles.pillLabel, { color: fg }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A small text pill that sits beside a title (venue Rename). */
export function TitlePill({
  label,
  icon,
  onPress,
  accessibilityLabel,
  testID,
}: {
  label: string;
  icon?: React.ReactNode;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      testID={testID}
      style={({ pressed }) => [
        styles.titlePill,
        {
          backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised,
        },
      ]}
    >
      {icon}
      <Text style={[styles.titlePillLabel, { color: colors.ink }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  round: {
    width: ROUND_BUTTON_SIZE,
    height: ROUND_BUTTON_SIZE,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listHeader: {
    gap: 6,
    paddingTop: 8,
    paddingBottom: 14,
  },
  screenTitle: {
    ...TYPE_RAMP.screenTitle,
    letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.035,
    marginTop: 8,
  },
  blurb: {
    ...TYPE_RAMP.bodySmall,
  },
  section: {
    gap: 10,
  },
  sectionTitle: {
    fontFamily: 'Figtree 800',
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
    letterSpacing: TYPE_RAMP.sectionTitle.fontSize * -0.02,
  },
  rowSub: {
    ...TYPE_RAMP.bodySmall,
  },
  creditedTile: {
    width: TILE_SIZE,
  },
  // Lines up with the text column the detail views put under a banner.
  bannerCredit: {
    width: '100%',
    maxWidth: DETAIL_SINGLE_COLUMN_MAX,
    alignSelf: 'center',
    paddingHorizontal: 16,
  },
  banner: {
    width: '100%',
    height: BANNER_HEIGHT,
    overflow: 'hidden',
  },
  tile: {
    width: TILE_SIZE,
    height: TILE_SIZE,
    borderRadius: RADII.lg,
    overflow: 'hidden',
    flexShrink: 0,
  },
  pill: {
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: RADII.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  pillFlex: {
    flexGrow: 1,
    flexBasis: 0,
  },
  pillLabel: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.body.fontSize,
  },
  titlePill: {
    minHeight: ROUND_BUTTON_SIZE,
    paddingHorizontal: 14,
    borderRadius: RADII.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  titlePillLabel: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
});
