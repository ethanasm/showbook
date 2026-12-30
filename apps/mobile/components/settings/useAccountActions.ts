/**
 * The account rows Me and the subscribe screen share: the data download,
 * signing out, and what happens once the account is deleted.
 */

import React from 'react';
import { Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { signOutAndRedirect, useAuth } from '@/lib/auth';
import { discardQueuedWrites } from '@/lib/cache';
import { API_URL } from '@/lib/env';
import { exportAccountData } from '@/lib/export-data';
import { deviceExport } from '@/lib/export-data-native';
import { useFeedback } from '@/lib/feedback';
import { signOutMessage } from '@/lib/me-settings';
import { useOfflineSync } from '@/lib/network';

export function useAccountActions(): {
  exporting: boolean;
  onExport: () => void;
  onSignOut: () => void;
  onAccountDeleted: () => void;
} {
  const router = useRouter();
  const { token, signOut } = useAuth();
  const { showToast } = useFeedback();
  const { count: pendingCount } = useOfflineSync();
  const [exporting, setExporting] = React.useState(false);

  const onExport = async (): Promise<void> => {
    if (!token || exporting) return;
    setExporting(true);
    try {
      const result = await exportAccountData(API_URL, token, deviceExport);
      if (result === 'saved') showToast({ kind: 'success', text: 'Your data is saved' });
    } catch {
      showToast({ kind: 'error', text: "Couldn't download your data. Try again." });
    } finally {
      setExporting(false);
    }
  };

  const leave = () => signOutAndRedirect(signOut, router);
  return {
    exporting,
    onExport: () => void onExport(),
    onSignOut: () =>
      Alert.alert('Sign out', signOutMessage(pendingCount), [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out', style: 'destructive', onPress: () => void leave() },
      ]),
    onAccountDeleted: () =>
      void discardQueuedWrites()
        .catch(() => undefined)
        .then(leave),
  };
}
