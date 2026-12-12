/**
 * OfflineEmptyState — placeholder shown on tabs that need a live connection
 * (Discover, Search, Spotify integrations). Composes the shared `EmptyState`
 * primitive with the WifiOff icon and an optional "Last online …" line
 * driven by `useNetwork().lastSeenOnline`.
 *
 * Screens render this inside their normal layout (TopBar + body) so the
 * back affordance and tab bar are still reachable while offline.
 */

import React from 'react';
import { Text, View, StyleSheet } from 'react-native';
import { WifiOff } from 'lucide-react-native';

import { EmptyState } from './EmptyState';
import { useTheme } from '@/lib/theme';
import { useNetwork } from '@/lib/network';
import { formatLastOnline } from '@/lib/system-states';
import { TYPE_RAMP } from '@/lib/theme-utils';

export interface OfflineEmptyStateProps {
  title?: string;
  subtitle?: string;
}

export function OfflineEmptyState({
  title = "You're offline",
  subtitle = "This view needs a connection. Try again when you're back online.",
}: OfflineEmptyStateProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { lastSeenOnline } = useNetwork();
  const lastOnlineLabel = lastSeenOnline ? formatLastOnline(lastSeenOnline) : null;

  return (
    <View style={styles.wrap}>
      <EmptyState
        icon={<WifiOff size={32} color={colors.muted} strokeWidth={1.8} />}
        title={title}
        subtitle={subtitle}
      />
      {lastOnlineLabel ? (
        <Text style={[styles.lastOnline, { color: colors.muted }]}>
          Last online {lastOnlineLabel}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lastOnline: {
    fontFamily: 'Geist Sans 500',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
    marginTop: -16,
    paddingBottom: 24,
  },
});
