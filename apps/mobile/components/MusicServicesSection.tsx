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
import { Globe, Music } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { trpc } from '@/lib/trpc';

export function MusicServicesSection(): React.JSX.Element | null {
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

  const setPublic = trpc.account.setAppleMusicPlaylistsPublic.useMutation({
    onSuccess: (_, { on }) => {
      if (!on) {
        showToast({
          kind: 'info',
          text: 'New playlists are private. Change ones already public in Apple Music.',
        });
      }
    },
    // Also after an error: the change may have been saved.
    onSettled: () => utils.account.access.invalidate(),
    onError: () => showToast({ kind: 'error', text: "Couldn't change that. Try again." }),
  });

  const playlistsPublic = setPublic.isPending
    ? setPublic.variables.on
    : access.data?.appleMusicPlaylistsPublic === true;
  const music = access.data?.music;
  const available = MUSIC_SERVICES.filter((service) => music?.[service].available);
  if (!music || available.length === 0) return null;
  const disabled = setService.isPending || !network.online;
  const publicDisabled = setPublic.isPending || !network.online;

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
              <RowSwitch
                on={on}
                disabled={disabled}
                label={`Use ${MUSIC_SERVICE_NAME[service]}`}
                testID={`music-switch-${service}`}
                onChange={(next) => setService.mutate({ service, on: next })}
              />
            }
          />
        );
      })}
      {music.appleMusic.available && music.appleMusic.on ? (
        <SettingsRow
          icon={Globe}
          label="Make my playlists public"
          detail={
            playlistsPublic
              ? 'Anyone can see new Apple Music ones and your name'
              : 'New Apple Music ones are private. Public ones show your name'
          }
          accessory={
            <RowSwitch
              on={playlistsPublic}
              disabled={publicDisabled}
              label="Make my playlists public on Apple Music"
              testID="music-switch-playlists-public"
              onChange={(on) => setPublic.mutate({ on })}
            />
          }
        />
      ) : null}
    </SettingsSection>
  );
}

/**
 * The Pressable is the 44pt target and carries the switch semantics; the
 * Switch inside only draws the state.
 */
function RowSwitch({
  on,
  disabled,
  label,
  testID,
  onChange,
}: {
  on: boolean;
  disabled: boolean;
  label: string;
  testID: string;
  onChange: (on: boolean) => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Pressable
      onPress={() => onChange(!on)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled }}
      accessibilityLabel={label}
      testID={testID}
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
  );
}

const styles = StyleSheet.create({
  hit: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  disabled: { opacity: 0.5 },
});
