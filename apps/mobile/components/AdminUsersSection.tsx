/**
 * AdminUsersSection — the Users panel at the top of the admin screen.
 * Mirrors the Users panel on the web `/admin` page
 * (`apps/web/app/(app)/admin/View.client.tsx`), same copy.
 *
 * One block per account: who it is, today's paid-API spend against the
 * per-account daily cap, and three switches.
 *  - Approved: an un-approved account is refused on its next request.
 *    Disabled on the admin's own row (the server refuses it too).
 *  - Gmail import, Spotify: per-account switches. Google and Spotify cap
 *    how many accounts may use each, so the counts sit above the list and
 *    turning one on past the limit comes back as an error with the
 *    server's message.
 *
 * Like the admin jobs in `AdminSection`, these mutations skip the offline
 * outbox: a queued "approve" replayed later would be wrong. The switches
 * are disabled offline instead.
 *
 * Rendered by `AdminSection`, which has already checked `admin.amIAdmin`.
 */

import React from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { SettingsSection } from './settings/SettingsList';
import {
  adminSpendNote,
  adminUserChangeError,
  adminUserCountRows,
  adminUserEmailLine,
  adminUserName,
  adminUserTitle,
  formatSpendOfCap,
  unapproveConfirmText,
} from '@/lib/admin-actions';
import { useFeedback } from '@/lib/feedback';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

type UserControl = 'approved' | 'gmail' | 'spotify';

export function AdminUsersSection(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { showToast } = useFeedback();
  const network = useNetwork();
  const utils = trpc.useUtils();

  const usersQuery = trpc.admin.listUsers.useQuery();
  const setApproved = trpc.admin.setUserApproved.useMutation();
  const setFeature = trpc.admin.setUserFeature.useMutation();
  const [pending, setPending] = React.useState<{ userId: string; control: UserControl } | null>(
    null,
  );

  const change = async (userId: string, control: UserControl, next: boolean): Promise<void> => {
    if (pending) return;
    setPending({ userId, control });
    try {
      if (control === 'approved') {
        await setApproved.mutateAsync({ userId, approved: next });
      } else {
        await setFeature.mutateAsync({ userId, feature: control, enabled: next });
      }
    } catch (err) {
      showToast({ kind: 'error', text: adminUserChangeError(err) });
    } finally {
      // Refetch on failure too: a refused change may mean the list is stale.
      // The admin's own switches feed the rest of the app (`account.access`
      // hides the Spotify entry points), so those are re-read as well.
      await Promise.all([
        utils.admin.listUsers.invalidate(),
        utils.account.access.invalidate(),
        utils.spotify.connectionStatus.invalidate(),
      ]);
      setPending(null);
    }
  };

  const confirmUnapprove = (userId: string, name: string): void => {
    Alert.alert(`Un-approve ${name}?`, unapproveConfirmText(name), [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Un-approve',
        style: 'destructive',
        onPress: () => {
          void change(userId, 'approved', false);
        },
      },
    ]);
  };

  const data = usersQuery.data;
  const locked = pending !== null || !network.online;

  return (
    <SettingsSection
      title="Users"
      caption="Approve accounts and turn on Gmail import and Spotify per account"
      testID="admin-users"
    >
      {!data ? (
        <View style={styles.block}>
          {usersQuery.error ? (
            <Text style={[styles.meta, { color: colors.danger }]}>{usersQuery.error.message}</Text>
          ) : (
            <ActivityIndicator color={colors.muted} />
          )}
        </View>
      ) : null}

      {data ? (
        <View style={styles.block} testID="admin-user-counts">
          {adminUserCountRows(data).map((row) => (
            <View key={row.label} style={styles.countRow}>
              <Text style={[styles.meta, { color: colors.muted }]}>{row.label}</Text>
              <Text style={[styles.countValue, { color: colors.ink }]}>{row.value}</Text>
            </View>
          ))}
          <Text style={[styles.meta, styles.note, { color: colors.muted }]}>
            {adminSpendNote(data.day, data.capUsd)}
          </Text>
          {!network.online ? (
            <Text style={[styles.meta, { color: colors.danger }]}>
              You are offline. Reconnect to change accounts.
            </Text>
          ) : null}
        </View>
      ) : null}

      {data && data.users.length === 0 ? (
        <View style={styles.block}>
          <Text style={[styles.meta, { color: colors.muted }]}>No accounts yet.</Text>
        </View>
      ) : null}

      {data?.users.map((user) => {
        const name = adminUserName(user);
        const email = adminUserEmailLine(user);
        const busy = pending?.userId === user.id ? pending.control : null;
        return (
          <View key={user.id} style={styles.block} testID={`admin-user-${user.id}`}>
            <Text style={[styles.name, { color: colors.ink }]} numberOfLines={1}>
              {adminUserTitle(user)}
            </Text>
            {email ? (
              <Text style={[styles.meta, { color: colors.muted }]} numberOfLines={1}>
                {email}
              </Text>
            ) : null}
            <Text style={[styles.meta, { color: colors.muted }]}>
              {formatSpendOfCap(user.spentTodayUsd, data.capUsd)} today
              {user.capReachedToday ? (
                <Text style={{ color: colors.danger }}> · Cap reached</Text>
              ) : null}
              {user.exempt ? ' · Not capped' : ''}
            </Text>
            <View style={styles.switches}>
              <UserSwitch
                label="Approved"
                name={name}
                value={user.approved}
                busy={busy === 'approved'}
                disabled={locked || user.isSelf}
                testID={`admin-user-${user.id}-approved`}
                onChange={(next) => {
                  if (next) void change(user.id, 'approved', true);
                  else confirmUnapprove(user.id, name);
                }}
              />
              <UserSwitch
                label="Gmail import"
                name={name}
                value={user.gmailEnabled}
                busy={busy === 'gmail'}
                disabled={locked}
                testID={`admin-user-${user.id}-gmail`}
                onChange={(next) => void change(user.id, 'gmail', next)}
              />
              <UserSwitch
                label="Spotify"
                name={name}
                value={user.spotifyEnabled}
                busy={busy === 'spotify'}
                disabled={locked}
                testID={`admin-user-${user.id}-spotify`}
                onChange={(next) => void change(user.id, 'spotify', next)}
              />
            </View>
          </View>
        );
      })}
    </SettingsSection>
  );
}

function UserSwitch({
  label,
  name,
  value,
  busy,
  disabled,
  testID,
  onChange,
}: {
  label: string;
  name: string;
  value: boolean;
  busy: boolean;
  disabled: boolean;
  testID: string;
  onChange: (next: boolean) => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  // The Pressable is the 44pt target and carries the switch semantics; the
  // Switch inside only draws the state (same pattern as the Regions screen).
  return (
    <Pressable
      onPress={() => onChange(!value)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={`${label}: ${name}`}
      testID={testID}
      style={[styles.switchHit, disabled && styles.disabled]}
    >
      <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
        <Switch
          value={value}
          disabled={disabled}
          trackColor={{ false: colors.ruleStrong, true: colors.positive }}
          thumbColor={colors.bg}
          accessibilityElementsHidden
        />
      </View>
      <Text style={[styles.switchLabel, { color: colors.ink }]}>{label}</Text>
      {busy ? <ActivityIndicator size="small" color={colors.muted} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  block: { paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
  countRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  countValue: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  note: { marginTop: 6 },
  name: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: TYPE_RAMP.body.lineHeight,
  },
  meta: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  switches: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 0, marginTop: 4 },
  switchHit: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  switchLabel: {
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
  },
  disabled: { opacity: 0.5 },
});
