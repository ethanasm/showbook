/** Home with nothing saved yet: one thing to do, and somewhere to look around. */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';
import { Button } from '../design-system';
import { HomeLink } from './HomeLink';
import { Eye } from '@/lib/icons';
import { useTheme } from '@/lib/theme';

const TICKET =
  'M8 0h54a8 8 0 0 1 8 8v36a7 7 0 0 0 0 14v34a8 8 0 0 1-8 8H8a8 8 0 0 1-8-8V58a7 7 0 0 0 0-14V8a8 8 0 0 1 8-8Z';

export function FirstVisit({ onAdd, onExplore }: { onAdd: () => void; onExplore: () => void }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <View testID="home-first-visit">
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.ink }]}>
        Your logbook
      </Text>
      <View style={styles.body}>
        <Svg width={168} height={136} viewBox="0 0 168 136" fill="none" accessibilityElementsHidden importantForAccessibility="no">
          <G stroke={colors.controlLine} strokeWidth={2}>
            <Path d={TICKET} transform="translate(14 32) rotate(-13 35 50)" />
            <Path d={TICKET} transform="translate(84 32) rotate(13 35 50)" />
          </G>
          <G transform="translate(49 18) rotate(-4 35 50)">
            <Path d={TICKET} fill={colors.accent} />
            <Path d="M14 24h34M14 37h24M14 84h22" stroke={colors.accentText} strokeWidth={3} strokeLinecap="round" />
            <Path d="M10 66h50" stroke={colors.accentText} strokeWidth={2} strokeDasharray="5 4" />
          </G>
        </Svg>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
          Remember every show
        </Text>
        <Text style={[styles.copy, { color: colors.muted }]}>
          Start with a past favorite or see what’s coming up. Log as many shows as you like for free.
        </Text>
        <Button label="Add a show" onPress={onAdd} size="lg" fullWidth testID="home-first-add" />
        <HomeLink label="Explore shows" Icon={Eye} onPress={onExplore} testID="home-first-explore" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { fontFamily: 'Figtree 800', fontSize: 22, lineHeight: 28, letterSpacing: -0.6 },
  body: { width: '100%', maxWidth: 440, alignSelf: 'center', alignItems: 'center', gap: 8, paddingTop: 48 },
  title: { fontFamily: 'Figtree 800', fontSize: 20, lineHeight: 26, letterSpacing: -0.4, marginTop: 16, textAlign: 'center' },
  copy: { fontFamily: 'Figtree 400', fontSize: 16, lineHeight: 23, textAlign: 'center', marginBottom: 12 },
});
