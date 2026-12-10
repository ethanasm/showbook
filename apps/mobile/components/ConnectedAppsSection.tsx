/**
 * CONNECTED APPS — MCP clients (Claude, Claude Code, ...) the user has
 * approved through the web consent page at /oauth/authorize. Mirrors the
 * "Connected apps" card on web Preferences. Connecting happens from the
 * client app itself, so this section only lists and disconnects.
 *
 * Disconnect deliberately bypasses the offline outbox (same reasoning as
 * AdminSection): it is a security action that should take effect now or
 * visibly fail, not replay later after a cold start. The button is
 * disabled while offline.
 */

import React from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Bot } from 'lucide-react-native';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useNetwork } from '@/lib/network';
import { useFeedback } from '@/lib/feedback';
import { connectedAppSubtitle } from '@/lib/connected-apps';

export function ConnectedAppsSection(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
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
    <>
      <Text style={[styles.sectionLabel, { color: colors.muted }]}>CONNECTED APPS</Text>
      <Text style={[styles.sectionCaption, { color: colors.faint }]}>
        AI assistants you&apos;ve let read and add to your Showbook. Connect one by adding
        Showbook as a connector in Claude.
      </Text>
      <View
        style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.rule }]}
        testID="me-connected-apps"
      >
        {rows.length === 0 ? (
          <View style={styles.row}>
            <Bot size={18} color={colors.muted} strokeWidth={2} />
            <Text style={[styles.rowSub, { color: colors.muted }]}>
              {!network.online ? 'Available when online' : list.isLoading ? 'Loading…' : 'No apps connected'}
            </Text>
          </View>
        ) : (
          rows.map((row, i) => (
            <View
              key={row.id}
              style={[
                styles.row,
                i < rows.length - 1 && {
                  borderBottomColor: colors.rule,
                  borderBottomWidth: StyleSheet.hairlineWidth,
                },
              ]}
            >
              <Bot size={18} color={colors.muted} strokeWidth={2} />
              <View style={styles.rowText}>
                <Text style={[styles.rowLabel, { color: colors.ink }]} numberOfLines={1}>
                  {row.clientName}
                </Text>
                <Text style={[styles.rowSub, { color: colors.muted }]} numberOfLines={1}>
                  {connectedAppSubtitle(row)}
                </Text>
              </View>
              <Pressable
                onPress={() => confirmRevoke(row.id, row.clientName)}
                disabled={revoke.isPending || !network.online}
                accessibilityRole="button"
                accessibilityLabel={`Disconnect ${row.clientName}`}
                testID={`connected-app-revoke-${i}`}
                style={({ pressed }) => [styles.revoke, pressed && styles.pressed]}
              >
                <Text style={[styles.revokeLabel, { color: colors.danger }]}>Disconnect</Text>
              </Pressable>
            </View>
          ))
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  sectionLabel: {
    fontFamily: 'Geist Sans 600',
    fontSize: 10.5,
    letterSpacing: 1.05,
    textTransform: 'uppercase',
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 8,
  },
  sectionCaption: {
    fontFamily: 'Geist Sans 400',
    fontSize: 12,
    lineHeight: 16,
    paddingHorizontal: 20,
    paddingBottom: 10,
    marginTop: -4,
  },
  card: {
    marginHorizontal: 16,
    borderRadius: RADII.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  rowText: { flex: 1, minWidth: 0 },
  rowLabel: { fontFamily: 'Geist Sans 500', fontSize: 14 },
  rowSub: { fontFamily: 'Geist Sans 400', fontSize: 11, marginTop: 2 },
  revoke: { paddingVertical: 6, paddingHorizontal: 4 },
  revokeLabel: { fontFamily: 'Geist Sans 500', fontSize: 13 },
  pressed: { opacity: 0.85 },
});
