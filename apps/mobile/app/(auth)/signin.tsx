/**
 * Sign-in screen (Datebook, `C-Mobile-Signin`).
 *
 * Layout (top → bottom):
 *   - A yellow hero with a screenshot of a predicted setlist. On phone it
 *     bleeds under the status bar with rounded bottom corners; on medium and
 *     tablet it is a rounded card at the top of the centred 480pt column.
 *   - BrandMark + `showbook` wordmark, the hero title, the subtitle, three
 *     benefits (`SIGNIN_BENEFITS`).
 *   - The sign-in error, when there is one, as a danger alert.
 *   - The ink "Sign in with Google" pill (spinner while signing in).
 *   - "Sign in with Apple", when the device and the server both support it.
 *   - "Try the demo", when the server has the demo account switched on.
 *   - Links to the terms and the privacy policy.
 *
 * The Google logo: the design uses a CSS conic-gradient which RN doesn't
 * support, so the button carries a white disc with a "G" instead.
 */

import React from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect } from 'expo-router';
import Svg, { Path } from 'react-native-svg';
import { SIGNIN_BENEFITS } from '@showbook/shared';
import { Check } from '@/lib/icons';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { canUseAppleSignIn, useAuth } from '@/lib/auth';
import { fetchSignInOptions } from '@/lib/signin-options';
import { API_URL } from '@/lib/env';
import { useLayout } from '@/lib/responsive';
import { dangerAlertColors } from '@/lib/system-states';
import { BrandMark } from '../../components/BrandMark';
import { ContentColumn } from '../../components/design-system';

// Not under `assets/`: that folder is a native path, and a change there needs
// a new app build. This ships with the JS bundle.
const SETLIST_SHOT = require('../../images/signin-setlist.webp') as number;

const APPLE_LOGO =
  'M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701';

const HERO_HEIGHT = 244;
const SHOT_WIDTH = 250;
// The picture's height over its width, and how much of its top (the show's
// header) is hidden so the setlist is what shows.
const SHOT_RATIO = 2;
const SHOT_SKIP = 0.68;

export default function SignInScreen(): React.JSX.Element {
  const { tokens, mode } = useTheme();
  const { colors } = tokens;
  const { signIn, signInWithApple, signInToDemo, isSigningIn, error, user } = useAuth();
  const [method, setMethod] = React.useState<'google' | 'apple' | 'demo'>('google');
  const [options, setOptions] = React.useState({ demo: false, apple: false });
  const { breakpoint } = useLayout();
  const insets = useSafeAreaInsets();
  const isPhone = breakpoint === 'phone';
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

  const alert = dangerAlertColors(mode);

  return (
    <SafeAreaView
      style={[styles.root, { backgroundColor: colors.bg }]}
      edges={isPhone ? ['bottom'] : ['top', 'bottom']}
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, !isPhone && styles.scrollContentCentered]}
        showsVerticalScrollIndicator={false}
      >
        <ContentColumn kind="narrow" style={styles.column}>
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[
              styles.hero,
              { backgroundColor: colors.accent },
              isPhone
                ? { height: HERO_HEIGHT + insets.top, marginHorizontal: -16, ...styles.heroPhone }
                : styles.heroCard,
            ]}
          >
            <View
              style={[
                styles.shot,
                { top: (isPhone ? insets.top : 0) + 28, borderColor: colors.accentText },
              ]}
            >
              <Image source={SETLIST_SHOT} style={styles.shotImage} />
            </View>
          </View>

          <View style={styles.brandRow}>
            <BrandMark size={34} />
            <Text style={[styles.wordmark, { color: colors.ink }]}>showbook</Text>
          </View>

          <Text accessibilityRole="header" style={[styles.heroTitle, { color: colors.ink }]}>
            Every show, worth remembering.
          </Text>

          <Text style={[styles.subtitle, { color: colors.muted }]}>
            A private logbook for the concerts, plays, sets, and festivals you&apos;ve seen, and the ones still ahead.
          </Text>

          <View style={styles.benefits}>
            {SIGNIN_BENEFITS.map((benefit) => (
              <View key={benefit} style={styles.benefit}>
                <Check size={18} color={colors.accentStrong} strokeWidth={2.4} />
                <Text style={[styles.benefitText, { color: colors.ink }]}>{benefit}</Text>
              </View>
            ))}
          </View>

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
            <>
              <Pressable
                onPress={start('demo', signInToDemo)}
                disabled={isSigningIn}
                accessibilityRole="button"
                accessibilityLabel="Try the demo"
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
                  <Text style={[styles.signInLabel, { color: colors.ink }]}>Try the demo</Text>
                )}
              </Pressable>
              <Text style={[styles.footer, { color: colors.muted }]}>
                Look around a sample account. No sign-in needed.
              </Text>
            </>
          ) : null}

          <Text style={[styles.footer, { color: colors.muted }]}>
            By continuing you agree to the{' '}
            <LegalLink path="/terms" label="terms" /> and the{' '}
            <LegalLink path="/privacy" label="privacy policy" />.
          </Text>
        </ContentColumn>
      </ScrollView>
    </SafeAreaView>
  );
}

function LegalLink({ path, label }: { path: string; label: string }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Text
      accessibilityRole="link"
      onPress={() => {
        if (API_URL) void Linking.openURL(`${API_URL}${path}`);
      }}
      style={[styles.legalLink, { color: colors.ink }]}
    >
      {label}
    </Text>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  scrollContentCentered: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingVertical: 32,
  },
  column: {
    gap: 14,
  },
  hero: {
    position: 'relative',
    overflow: 'hidden',
    marginBottom: 10,
  },
  heroPhone: {
    borderBottomLeftRadius: RADII.xl,
    borderBottomRightRadius: RADII.xl,
  },
  heroCard: {
    height: HERO_HEIGHT,
    borderRadius: RADII.xl,
  },
  shot: {
    position: 'absolute',
    left: '50%',
    marginLeft: -SHOT_WIDTH / 2,
    width: SHOT_WIDTH,
    height: HERO_HEIGHT - 28,
    overflow: 'hidden',
    borderWidth: 5,
    borderBottomWidth: 0,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    backgroundColor: '#FFFFFF',
  },
  shotImage: {
    position: 'absolute',
    left: 0,
    top: -(SHOT_WIDTH - 10) * SHOT_SKIP,
    width: SHOT_WIDTH - 10,
    height: (SHOT_WIDTH - 10) * SHOT_RATIO,
  },
  benefits: {
    gap: 6,
  },
  benefit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  benefitText: {
    flex: 1,
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: TYPE_RAMP.body.lineHeight,
  },
  legalLink: {
    textDecorationLine: 'underline',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  wordmark: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: 21,
    letterSpacing: -0.6,
  },
  heroTitle: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: 34,
    lineHeight: 36,
    letterSpacing: 34 * -0.04,
  },
  subtitle: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: TYPE_RAMP.body.lineHeight,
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
