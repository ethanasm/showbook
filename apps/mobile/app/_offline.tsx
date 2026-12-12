/**
 * Cold-launch full-screen offline state.
 *
 * Rendered by `app/index.tsx` when the app boots without a network and
 * without a usable cache snapshot — the normal redirects to (auth) or
 * (tabs) would otherwise produce a blank shell.
 *
 * Datebook: the shared `SystemState` (icon tile, title, body, "Last online"
 * line, then a yellow Try again pill when the parent passes a retry
 * handler), centred in a 480pt column on medium and tablet. No router
 * navigation here — the reconnect handler lives at the layout level.
 */

import React from 'react';
import { WifiOff, RefreshCw } from 'lucide-react-native';

import { useTheme } from '@/lib/theme';
import { useNetwork } from '@/lib/network';
import { formatLastOnline } from '@/lib/system-states';
import { SystemState } from '../components/SystemState';
import { Button } from '../components/design-system';

export interface OfflineScreenProps {
  /** Optional retry handler — pulled by the index gate when present. */
  onRetry?: () => void;
}

export default function OfflineScreen({ onRetry }: OfflineScreenProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { lastSeenOnline } = useNetwork();

  return (
    <SystemState
      icon={<WifiOff size={32} color={colors.muted} strokeWidth={1.8} />}
      title="You’re offline"
      body="Showbook needs a connection to load your shows. We’ll pick up where you left off as soon as you’re back."
      meta={lastSeenOnline ? `Last online ${formatLastOnline(lastSeenOnline)}` : null}
    >
      {onRetry ? (
        <Button
          label="Try again"
          onPress={onRetry}
          size="lg"
          fullWidth
          leftIcon={<RefreshCw size={16} color={colors.accentText} strokeWidth={2} />}
        />
      ) : null}
    </SystemState>
  );
}
