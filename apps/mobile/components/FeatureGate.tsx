/**
 * FeatureGate — wraps a screen that needs a per-account switch and can be
 * reached by a direct route. Used by the Spotify integration screen.
 *
 * With the switch on it renders the screen. Without it, it renders the
 * settings shell with one neutral line in place of the flow, so the
 * screen's own hooks (OAuth, scan, import) never mount. The entry points
 * that lead here are hidden for the same accounts; this covers a deep link
 * or a row tapped just before the switch was turned off.
 *
 * Offline with no cached answer, a screen other than Spotify renders as well:
 * it shows its own "connect when online" state there, with no control on it,
 * and the gate decides once the connection is back.
 */

import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { SettingsScreen } from './settings/SettingsList';
import {
  FEATURE_CHECK_FAILED_COPY,
  FEATURE_OFF_COPY,
  featureGateState,
  type AccessFeature,
} from '@/lib/account-access';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { trpc } from '@/lib/trpc';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { useAccountAccess } from '@/lib/useAccountAccess';

export interface FeatureGateProps {
  feature: AccessFeature;
  /** Screen title for the shell shown in place of the flow. */
  title: string;
  children: React.ReactNode;
}

export function FeatureGate({ feature, title, children }: FeatureGateProps): React.JSX.Element {
  const { tokens } = useTheme();
  const router = useRouter();
  const network = useNetwork();
  const access = useAccountAccess();
  const utils = trpc.useUtils();
  const state = featureGateState(access, feature, network.online);

  // Spotify is never named to an account that may not have it, so offline
  // without an answer it gets the neutral shell instead of its own screen.
  if (state === 'on' || (state === 'offline' && feature !== 'spotify')) return <>{children}</>;

  return (
    <SettingsScreen
      title={title}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/me'))}
    >
      <View style={styles.state} testID={`feature-gate-${feature}-${state}`}>
        {state === 'off' ? (
          <Text style={[styles.text, { color: tokens.colors.muted }]}>
            {FEATURE_OFF_COPY[feature]}
          </Text>
        ) : state === 'error' || state === 'offline' ? (
          <>
            <Text style={[styles.text, { color: tokens.colors.muted }]}>
              {FEATURE_CHECK_FAILED_COPY}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void utils.account.access.invalidate()}
              style={styles.retry}
              testID={`feature-gate-${feature}-retry`}
            >
              <Text style={[styles.text, { color: tokens.colors.ink }]}>Try again</Text>
            </Pressable>
          </>
        ) : (
          <ActivityIndicator color={tokens.colors.muted} />
        )}
      </View>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  state: {
    minHeight: 360,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  retry: {
    marginTop: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  text: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 21,
    textAlign: 'center',
  },
});
