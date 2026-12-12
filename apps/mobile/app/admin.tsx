/**
 * Admin — operator-only jobs, the mobile mirror of web /admin. Reached
 * from the Admin row on Me, which only renders for `admin.amIAdmin`.
 * `AdminSection` re-checks the same query and renders nothing for a
 * non-admin, so a deep link to /admin shows only the header and a note.
 */

import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { AdminSection } from '../components/AdminSection';
import { SettingsScreen } from '../components/settings/SettingsList';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

export default function AdminScreen(): React.JSX.Element {
  const router = useRouter();
  const { tokens } = useTheme();
  const { token } = useAuth();
  const adminQuery = trpc.admin.amIAdmin.useQuery(undefined, { enabled: Boolean(token) });
  const notAdmin = adminQuery.isSuccess && !adminQuery.data?.isAdmin;

  return (
    <SettingsScreen
      title="Admin"
      subtitle="Operator-only jobs. Each one spends API budget or changes shared rows, so run it deliberately."
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/me'))}
    >
      {notAdmin ? (
        <Text style={[styles.note, { color: tokens.colors.muted }]}>
          Admin tools are only available to operators.
        </Text>
      ) : null}
      <AdminSection />
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  note: {
    fontFamily: 'Geist Sans 400',
    fontSize: TYPE_RAMP.body.fontSize,
    paddingHorizontal: 4,
    paddingTop: 16,
  },
});
