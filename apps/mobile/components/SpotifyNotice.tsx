/** The Spotify privacy and terms wording, closed until it is opened. */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SPOTIFY_NOTICE } from '@showbook/shared';

import { useTheme } from '@/lib/theme';

export function SpotifyNotice(): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const [open, setOpen] = React.useState(false);
  const text = [styles.text, { color: colors.ink }];
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        style={styles.toggle}
        testID="spotify-notice-toggle"
      >
        <Text style={[...text, styles.link]}>{SPOTIFY_NOTICE.title}</Text>
      </Pressable>
      {open ? (
        <View style={styles.body} testID="spotify-notice">
          <Text style={text}>{SPOTIFY_NOTICE.intro}</Text>
          <Text accessibilityRole="header" style={[...text, styles.heading]}>Privacy</Text>
          {SPOTIFY_NOTICE.privacy.map((item) => (
            <Text key={item} style={text}>{`• ${item}`}</Text>
          ))}
          <Text accessibilityRole="header" style={[...text, styles.heading]}>Terms</Text>
          {SPOTIFY_NOTICE.terms.map((item) => (
            <Text key={item} style={text}>{`• ${item}`}</Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  toggle: { minHeight: 44, justifyContent: 'center' },
  link: { textDecorationLine: 'underline' },
  body: { gap: 8 },
  heading: { fontFamily: 'Figtree 600' },
  text: { fontFamily: 'Figtree 400', fontSize: 13, lineHeight: 19 },
});
