/**
 * SystemState — the full-screen message used by the offline screen, the
 * over-quota screen and the error fallback.
 *
 * Datebook: an icon in a filled tile (`surfaceRaised`, or the danger tint
 * for `tone="danger"`), a Figtree 800 title at the screen-title size, a
 * `muted` body, an optional meta line, then the screen's actions stacked
 * full width. Centred in a 480pt column on medium and tablet.
 */

import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { dangerAlertColors } from '@/lib/system-states';
import { ContentColumn } from './design-system';

export interface SystemStateProps {
  icon: React.ReactNode;
  tone?: 'neutral' | 'danger';
  title: string;
  body?: string;
  meta?: string | null;
  /** Cards and buttons below the copy, stacked full width. */
  children?: React.ReactNode;
  testID?: string;
}

export function SystemState({
  icon,
  tone = 'neutral',
  title,
  body,
  meta,
  children,
  testID,
}: SystemStateProps): React.JSX.Element {
  const { tokens, mode } = useTheme();
  const { colors } = tokens;
  const tileBg = tone === 'danger' ? dangerAlertColors(mode).background : colors.surfaceRaised;

  return (
    <ScrollView
      style={[styles.scroll, { backgroundColor: colors.bg }]}
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
    >
      <ContentColumn kind="narrow" testID={testID} style={styles.column}>
        <View style={[styles.tile, { backgroundColor: tileBg }]}>{icon}</View>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
          {title}
        </Text>
        {body ? <Text style={[styles.body, { color: colors.muted }]}>{body}</Text> : null}
        {meta ? <Text style={[styles.meta, { color: colors.muted }]}>{meta}</Text> : null}
        {children ? <View style={styles.actions}>{children}</View> : null}
      </ContentColumn>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 32,
  },
  column: {
    alignItems: 'center',
    gap: 10,
  },
  tile: {
    width: 68,
    height: 68,
    borderRadius: RADII.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  title: {
    fontFamily: TYPE_RAMP.screenTitle.fontFamily,
    fontSize: TYPE_RAMP.screenTitle.fontSize,
    lineHeight: TYPE_RAMP.screenTitle.lineHeight,
    letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.03,
    textAlign: 'center',
  },
  body: {
    fontFamily: TYPE_RAMP.body.fontFamily,
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: TYPE_RAMP.body.lineHeight,
    textAlign: 'center',
    maxWidth: 360,
  },
  meta: {
    fontFamily: 'Geist Sans 500',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
    fontVariant: TYPE_RAMP.bodySmall.fontVariant,
    textAlign: 'center',
  },
  actions: {
    alignSelf: 'stretch',
    gap: 8,
    marginTop: 18,
  },
});
