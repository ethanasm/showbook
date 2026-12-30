/**
 * Who took the hero photo above. What each source asks for is in
 * `PhotoCredit` (`@showbook/shared`). Mirrors the web `PhotoCredit`.
 */

import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import Svg, { Path } from 'react-native-svg';
import { GOOGLE_MAPS_LOGO, type PhotoCredit as Credit } from '@showbook/shared';
import { useTheme } from '@/lib/theme';

function open(url: string): void {
  void WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url).catch(() => undefined));
}

function CreditLink({ url, children }: { url: string | null; children: string }): React.JSX.Element {
  if (!url) return <Text>{children}</Text>;
  return (
    <Text accessibilityRole="link" onPress={() => open(url)} style={styles.link}>
      {children}
    </Text>
  );
}

export function PhotoCredit({ credit }: { credit: Credit }): React.JSX.Element {
  const { tokens, mode } = useTheme();
  const text = [styles.text, { color: tokens.colors.muted }];

  if (credit.source === 'google') {
    return (
      <View style={styles.row} testID="photo-credit">
        {credit.author ? (
          <Text style={text}>
            Photo: <CreditLink url={credit.authorUrl}>{credit.author}</CreditLink>
          </Text>
        ) : null}
        <Pressable
          onPress={() => open(credit.sourceUrl)}
          accessibilityRole="link"
          accessibilityLabel="Google Maps"
          hitSlop={10}
        >
          <Svg
            width={GOOGLE_MAPS_LOGO.width}
            height={GOOGLE_MAPS_LOGO.height}
            viewBox={`0 0 ${GOOGLE_MAPS_LOGO.width} ${GOOGLE_MAPS_LOGO.height}`}
          >
            {GOOGLE_MAPS_LOGO.paths.map((d) => (
              <Path
                key={d}
                d={d}
                fill={mode === 'dark' ? GOOGLE_MAPS_LOGO.onDark : GOOGLE_MAPS_LOGO.onLight}
              />
            ))}
          </Svg>
        </Pressable>
      </View>
    );
  }
  return (
    <View style={styles.row} testID="photo-credit">
      <Text style={text}>
        {/* The licenses ask to say that a photo was changed. */}
        Photo: {credit.author ? `${credit.author} (cropped), ` : ''}
        {credit.license ? (
          <>
            <CreditLink url={credit.licenseUrl}>{credit.license}</CreditLink>
            {', '}
          </>
        ) : null}
        <CreditLink url={credit.sourceUrl}>Wikimedia Commons</CreditLink>
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 12,
    rowGap: 10,
    paddingTop: 10,
    paddingBottom: 5,
  },
  text: {
    fontFamily: 'Figtree 500',
    fontSize: 12,
    lineHeight: 17,
    flexShrink: 1,
  },
  link: {
    textDecorationLine: 'underline',
  },
});
