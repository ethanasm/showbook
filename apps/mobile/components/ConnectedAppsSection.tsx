/**
 * Connected apps — MCP clients (Claude, Claude Code, ...) the user approved
 * through the web consent page at /oauth/authorize. Mirrors the "Connected
 * apps" card on web Preferences. Connecting happens from the client app,
 * so this section only lists and disconnects.
 *
 * Disconnect deliberately bypasses the offline outbox (same reasoning as
 * AdminSection): it is a security action that should take effect now or
 * visibly fail, not replay later after a cold start. The button is
 * disabled while offline. Datebook: a labelled "Disconnect" pill in the
 * row's trailing slot, not an icon.
 */

import React from 'react';
import { Alert } from 'react-native';
import { Link } from 'lucide-react-native';
import { SettingsRow, SettingsSection, SettingsTextButton } from './settings/SettingsList';
import { trpc } from '@/lib/trpc';
import { useNetwork } from '@/lib/network';
import { useFeedback } from '@/lib/feedback';
import { connectedAppSubtitle } from '@/lib/connected-apps';

export function ConnectedAppsSection(): React.JSX.Element {
  const network = useNetwork();
  const { showToast } = useFeedback();
  const utils = trpc.useUtils();
  const list = trpc.mcpConnections.list.useQuery(undefined, { enabled: network.online });
  const revoke = trpc.mcpConnections.revoke.useMutation({
    onSuccess: () => {
      showToast({ kind: 'success', text: 'App disconnected' });
      void utils.mcpConnections.list.invalidate();
    },
    onError: (err) => showToast({ kind: 'error', text: err.message }),
  });

  const rows = list.data ?? [];

  const confirmRevoke = (id: string, name: string) => {
    Alert.alert(`Disconnect ${name}?`, 'It will lose access to your Showbook right away.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Disconnect', style: 'destructive', onPress: () => revoke.mutate({ id }) },
    ]);
  };

  return (
    <SettingsSection
      title="Connected apps"
      caption="AI assistants you've let read and add to your Showbook. Connect one by adding Showbook as a connector in Claude."
      testID="me-connected-apps"
    >
      {rows.length === 0 ? (
        <SettingsRow
          icon={Link}
          label={
            !network.online
              ? 'Available when online'
              : list.isLoading
                ? 'Loading…'
                : 'No apps connected'
          }
        />
      ) : (
        rows.map((row, i) => (
          <SettingsRow
            key={row.id}
            icon={Link}
            label={row.clientName}
            detail={connectedAppSubtitle(row)}
            accessory={
              <SettingsTextButton
                label="Disconnect"
                danger
                onPress={() => confirmRevoke(row.id, row.clientName)}
                disabled={revoke.isPending || !network.online}
                accessibilityLabel={`Disconnect ${row.clientName}`}
                testID={`connected-app-revoke-${i}`}
              />
            }
          />
        ))
      )}
    </SettingsSection>
  );
}
