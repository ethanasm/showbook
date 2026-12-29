/**
 * The switch for each music service the account can have. Off hides the
 * service everywhere; the connection stays until it is disconnected. Web
 * mirror: `MusicServicesCard` in Preferences.
 */

import React from 'react';
import { Pressable, StyleSheet, Switch, View } from 'react-native';
import { SettingsRow, SettingsSection } from './settings/SettingsList';
import { MUSIC_SERVICE_NAME, MUSIC_SERVICES } from '@/lib/account-access';
import { useAuth } from '@/lib/auth';
import { useFeedback } from '@/lib/feedback';
import { Music } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { trpc } from '@/lib/trpc';

export function MusicServicesSection(): React.JSX.Element | null {
  const { colors } = useTheme().tokens;
  const { token } = useAuth();
  const network = useNetwork();
  const { showToast } = useFeedback();
  const utils = trpc.useUtils();
  const access = trpc.account.access.useQuery(undefined, {
    enabled: Boolean(token),
    staleTime: 60_000,
  });
  const setService = trpc.account.setMusicService.useMutation({
    onSuccess: async () => {
      await utils.account.access.invalidate();
      void utils.spotify.connectionStatus.invalidate();
      void utils.appleMusic.connectionStatus.invalidate();
    },
    onError: () => showToast({ kind: 'error', text: "Couldn't change that. Try again." }),
  });

  const music = access.data?.music;
  const available = MUSIC_SERVICES.filter((service) => music?.[service].available);
  if (!music || available.length === 0) return null;
  const disabled = setService.isPending || !network.online;

  return (
    <SettingsSection title="Music services">
      {available.map((service) => {
        const changing = setService.isPending && setService.variables.service === service;
        const on = changing ? setService.variables.on : music[service].on;
        return (
          <SettingsRow
            key={service}
            icon={Music}
            label={MUSIC_SERVICE_NAME[service]}
            detail={
              on ? 'Shown on shows and artists' : 'Hidden. Your connection is kept.'
            }
            accessory={
              // The Pressable is the 44pt target and carries the switch
              // semantics; the Switch inside only draws the state.
              <Pressable
                onPress={() => setService.mutate({ service, on: !on })}
                disabled={disabled}
                accessibilityRole="switch"
                accessibilityState={{ checked: on, disabled }}
                accessibilityLabel={`Use ${MUSIC_SERVICE_NAME[service]}`}
                testID={`music-switch-${service}`}
                style={[styles.hit, disabled && styles.disabled]}
              >
                <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
                  <Switch
                    value={on}
                    disabled={disabled}
                    trackColor={{ false: colors.ruleStrong, true: colors.positive }}
                    thumbColor={colors.bg}
                    accessibilityElementsHidden
                  />
                </View>
              </Pressable>
            }
          />
        );
      })}
    </SettingsSection>
  );
}

const styles = StyleSheet.create({
  hit: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  disabled: { opacity: 0.5 },
});
