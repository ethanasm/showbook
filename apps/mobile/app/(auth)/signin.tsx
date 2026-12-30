/**
 * Sign-in screen (Datebook).
 *
 * Layout (top → bottom):
 *   - A yellow page with the logo and a fan of tickets (`SigninArt`), which
 *     takes the height the sheet leaves.
 *   - A dark sheet with rounded top corners: the title and subtitle, then:
 *   - The sign-in error, when there is one, as a danger alert.
 *   - The ink "Sign in with Google" pill (spinner while signing in).
 *   - "Sign in with Apple", when the device and the server both support it.
 *   - "Try the demo", when the server has the demo account switched on.
 *   - Links to the terms, the privacy policy and the support page.
 *
 * The colours are the same in light and dark mode, like the website's.
 *
 * The Google logo: the design uses a CSS conic-gradient which RN doesn't
 * support, so the button carries a white disc with a "G" instead.
 */

import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import Svg, { Path } from 'react-native-svg';
import { SIGNIN_SUBTITLE, SIGNIN_TITLE } from '@showbook/shared';
import { DARK_COLORS, RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { canUseAppleSignIn, useAuth } from '@/lib/auth';
import { fetchSignInOptions } from '@/lib/signin-options';
import { API_URL } from '@/lib/env';
import { dangerAlertColors } from '@/lib/system-states';
import { BrandMark } from '../../components/BrandMark';
import { ContentColumn } from '../../components/design-system';
import { LegalLink } from '../../components/LegalLink';
import { SigninArt } from '../../components/SigninArt';

const APPLE_LOGO =
  'M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701';

/** How far the sheet overlaps the picture, so its corners show yellow. */
const SHEET_OVERLAP = 28;
const colors = DARK_COLORS;

export default function SignInScreen(): React.JSX.Element {
  const { signIn, signInWithApple, signInToDemo, isSigningIn, error, user } = useAuth();
  const [method, setMethod] = React.useState<'google' | 'apple' | 'demo'>('google');
  const [options, setOptions] = React.useState({ demo: false, apple: false });
  const insets = useSafeAreaInsets();
  // Short phones: the title and the buttons matter more than the subtitle.
  const { height, fontScale } = useWindowDimensions();
  const short = height < 740;
  // Only the button that was tapped shows the spinner.
  const busy = isSigningIn ? method : null;
  const start = (next: typeof method, run: () => Promise<void>) => () => {
    setMethod(next);
    void run();
  };

  React.useEffect(() => {
    let cancelled = false;
    void Promise.all([fetchSignInOptions(API_URL), canUseAppleSignIn()]).then(([server, device]) => {
      if (!cancelled) setOptions({ demo: server.demo, apple: server.apple && device });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // The index gate decides between the first-run wizard and the tabs
  // (it checks the server-side onboarding record first).
  if (user) {
    return <Redirect href="/" />;
  }

  const alert = dangerAlertColors('dark');

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <SigninArt topInset={insets.top} overlap={SHEET_OVERLAP} />
        <View style={[styles.brandRow, { top: insets.top + 12 }]}>
          <BrandMark size={44} fill={colors.accentText} letter={colors.accent} />
          <Text style={styles.wordmark}>showbook</Text>
        </View>

        <View style={[styles.sheet, { paddingBottom: Math.max(20, insets.bottom + 8) }]}>
          <ContentColumn kind="narrow" style={styles.column}>
            <Text
              accessibilityRole="header"
              style={[
                styles.heroTitle,
                short && styles.heroTitleShort,
                // Breaks after "life", at any system text size.
                { maxWidth: (short ? 184 : 226) * fontScale },
              ]}
            >
              {SIGNIN_TITLE}
            </Text>

            {short ? null : <Text style={styles.subtitle}>{SIGNIN_SUBTITLE}</Text>}

            {error ? (
              <View
                accessibilityRole="alert"
                style={[styles.errorBanner, { backgroundColor: alert.background }]}
              >
                <Text style={[styles.errorText, { color: alert.text }]}>{error}</Text>
              </View>
            ) : null}

            <Pressable
              onPress={start('google', signIn)}
              disabled={isSigningIn}
              accessibilityRole="button"
              accessibilityLabel="Sign in with Google"
              accessibilityState={{ busy: busy === 'google', disabled: isSigningIn }}
              style={({ pressed }) => [
                styles.signInButton,
                { backgroundColor: colors.ink },
                (pressed || isSigningIn) && styles.pressed,
              ]}
            >
              {busy === 'google' ? (
                <ActivityIndicator color={colors.bg} />
              ) : (
                <>
                  <View style={[styles.googleLogo, { backgroundColor: colors.bg }]}>
                    <Text style={[styles.googleLetter, { color: colors.ink }]}>G</Text>
                  </View>
                  <Text style={[styles.signInLabel, { color: colors.bg }]}>Sign in with Google</Text>
                </>
              )}
            </Pressable>

            {options.apple ? (
              <Pressable
                onPress={start('apple', signInWithApple)}
                disabled={isSigningIn}
                accessibilityRole="button"
                accessibilityLabel="Sign in with Apple"
                accessibilityState={{ busy: busy === 'apple', disabled: isSigningIn }}
                style={({ pressed }) => [
                  styles.signInButton,
                  { backgroundColor: colors.ink },
                  (pressed || isSigningIn) && styles.pressed,
                ]}
              >
                {busy === 'apple' ? (
                  <ActivityIndicator color={colors.bg} />
                ) : (
                  <>
                    <Svg width={20} height={20} viewBox="0 0 24 24">
                      <Path d={APPLE_LOGO} fill={colors.bg} />
                    </Svg>
                    <Text style={[styles.signInLabel, { color: colors.bg }]}>Sign in with Apple</Text>
                  </>
                )}
              </Pressable>
            ) : null}

            {options.demo ? (
              <Pressable
                onPress={start('demo', signInToDemo)}
                disabled={isSigningIn}
                accessibilityRole="button"
                accessibilityLabel="Try the demo, no sign-in"
                accessibilityState={{ busy: busy === 'demo', disabled: isSigningIn }}
                style={({ pressed }) => [
                  styles.demoButton,
                  { backgroundColor: colors.surfaceRaised },
                  (pressed || isSigningIn) && styles.pressed,
                ]}
              >
                {busy === 'demo' ? (
                  <ActivityIndicator color={colors.ink} />
                ) : (
                  <Text style={[styles.signInLabel, { color: colors.ink }]}>
                    Try the demo, no sign-in
                  </Text>
                )}
              </Pressable>
            ) : null}

            <Text style={[styles.footer, { color: colors.muted }]}>
              By continuing you agree to the{' '}
              <LegalLink path="/terms" label="terms" color={colors.ink} /> and the{' '}
              <LegalLink path="/privacy" label="privacy policy" color={colors.ink} />.{' '}
              <LegalLink path="/support" label="Need help?" color={colors.ink} />
            </Text>
          </ContentColumn>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.accent,
  },
  scrollContent: {
    flexGrow: 1,
  },
  brandRow: {
    position: 'absolute',
    left: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  wordmark: {
    color: colors.accentText,
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: 22,
    letterSpacing: -0.66,
  },
  sheet: {
    marginTop: -SHEET_OVERLAP,
    paddingTop: 26,
    paddingHorizontal: 16,
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    backgroundColor: colors.bg,
  },
  column: {
    gap: 10,
  },
  heroTitle: {
    color: colors.ink,
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: 54,
    lineHeight: 52,
    letterSpacing: 54 * -0.055,
  },
  heroTitleShort: {
    fontSize: 44,
    lineHeight: 43,
    letterSpacing: 44 * -0.055,
  },
  subtitle: {
    marginBottom: 6,
    color: colors.muted,
    fontFamily: 'Figtree 500',
    fontSize: 16,
    lineHeight: 22,
  },
  errorBanner: {
    borderRadius: RADII.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  errorText: {
    fontFamily: 'Figtree 600',
    fontSize: 14,
    lineHeight: 20,
  },
  signInButton: {
    borderRadius: RADII.pill,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    minHeight: 54,
  },
  demoButton: {
    borderRadius: RADII.pill,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  pressed: {
    opacity: 0.85,
  },
  googleLogo: {
    width: 24,
    height: 24,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleLetter: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: 14,
  },
  signInLabel: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
  },
  footer: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
    textAlign: 'center',
  },
});
