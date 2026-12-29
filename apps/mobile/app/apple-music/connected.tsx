/**
 * Where the browser lands after Apple Music sign-in, with the sealed claim to
 * store (`lib/apple-music-connection.ts`). Goes back to the screen that asked
 * once it is stored, so what the user started can carry on there.
 */

import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { SettingsScreen } from '../../components/settings/SettingsList';
import { useAuth } from '@/lib/auth';
import { useFeedback } from '@/lib/feedback';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

export default function AppleMusicConnectedRoute(): React.JSX.Element | null {
  const params = useLocalSearchParams<{ claim?: string | string[] }>();
  const claim = Array.isArray(params.claim) ? params.claim[0] : params.claim;
  const { token, isLoading } = useAuth();
  // Opened from cold, the app is still reading its saved sign-in.
  if (isLoading) return null;
  if (!token || !claim) return <Redirect href="/" />;
  return <FinishConnect claim={claim} />;
}

function FinishConnect({ claim }: { claim: string }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const router = useRouter();
  const utils = trpc.useUtils();
  const { showToast } = useFeedback();
  const [failed, setFailed] = React.useState(false);
  const started = React.useRef(false);

  const leave = React.useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/integrations/apple-music');
  }, [router]);

  React.useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        await utils.client.appleMusic.finishMobileConnect.mutate({ claim });
      } catch {
        setFailed(true);
        return;
      }
      showToast({ kind: 'success', text: 'Apple Music connected' });
      leave();
      await utils.appleMusic.invalidate();
    })();
  }, [claim, leave, showToast, utils]);

  return (
    <SettingsScreen title="Apple Music" onBack={leave}>
      <View style={styles.state} testID="apple-music-finish">
        {failed ? (
          <Text style={[styles.text, { color: colors.muted }]}>
            Apple Music wasn&apos;t connected. Go back and try again.
          </Text>
        ) : (
          <ActivityIndicator color={colors.muted} />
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
  text: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 21,
    textAlign: 'center',
  },
});
