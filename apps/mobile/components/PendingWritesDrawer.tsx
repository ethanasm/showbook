/**
 * PendingWritesDrawer — bottom sheet listing the offline outbox.
 *
 * Read-only consumer of `lib/cache/outbox.ts`. Each row shows the mutation
 * label + a relative timestamp + the last error (if any), and a labelled
 * Discard button (Datebook: no bare icon buttons on rows). The Retry
 * button kicks the parent-supplied `onRetry` (which calls into
 * `replayOutboxOnce`); Discard drops the row from the outbox.
 *
 * The drawer doesn't subscribe to anything — `entries` is passed in from
 * the parent, which is the bridge that owns the polling cadence + the
 * outbox singleton. Keeping the component dumb means it composes with
 * any state source without re-reading the disk.
 */

import React from 'react';
import { Alert, View, Text, StyleSheet } from 'react-native';
import { Inbox, RefreshCw } from '@/lib/icons';

import { Sheet } from './Sheet';
import { EmptyState } from './EmptyState';
import { Button } from './design-system';
import { toUserMessage } from '@/lib/errors';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import type { PendingWrite, PendingMutation } from '@/lib/network';

export interface PendingWritesDrawerProps {
  open: boolean;
  onClose: () => void;
  entries: PendingWrite[];
  onRetry: () => void;
  onDiscard: (id: string) => void;
  /** Disable the global Retry CTA when offline. */
  online: boolean;
  /** True while a replay pass is in flight — disables Retry. */
  syncing?: boolean;
}

export const MUTATION_LABEL: Record<PendingMutation, string> = {
  'shows.create': 'Create show',
  'shows.update': 'Edit show',
  'shows.delete': 'Delete show',
  'shows.updateState': 'Change show status',
  'shows.setSetlist': 'Update setlist',
  'shows.setNotes': 'Update notes',
  'shows.setPlan': 'Update doors and entry',
  'shows.setAttendance': 'Update attendance',
  'shows.addMemory': 'Add a memory',
  'shows.setTicketStatus': 'Update ticket status',
  'venues.follow': 'Follow venue',
  'venues.unfollow': 'Unfollow venue',
  'venues.rename': 'Rename venue',
  'venues.resetName': 'Reset venue name',
  'performers.follow': 'Follow artist',
  'performers.unfollow': 'Unfollow artist',
  'preferences.update': 'Update preferences',
  'preferences.addRegion': 'Add region',
  'preferences.removeRegion': 'Remove region',
  'preferences.toggleRegion': 'Toggle region',
  'spotify.createHypePlaylist': 'Create hype playlist',
  'spotify.createHeardPlaylist': 'Create heard playlist',
  'appleMusic.createPlaylist': 'Create Apple Music playlist',
  'discover.watchlist': 'Watch show',
  'discover.unwatchlist': 'Stop watching show',
};

export function PendingWritesDrawer({
  open,
  onClose,
  entries,
  onRetry,
  onDiscard,
  online,
  syncing,
}: PendingWritesDrawerProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;

  const headerSubtitle =
    entries.length === 0
      ? 'No pending changes'
      : `${entries.length} pending change${entries.length === 1 ? '' : 's'}`;

  const retryDisabled = !online || syncing || entries.length === 0;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      fit
      estimatedContentHeight={entries.length === 0 ? 280 : 80 + entries.length * 72}
    >
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={[styles.title, { color: colors.ink }]}>Pending changes</Text>
          <Text style={[styles.subtitle, { color: colors.muted }]}>{headerSubtitle}</Text>
        </View>
        <Button
          label={syncing ? 'Syncing…' : 'Retry all'}
          size="sm"
          onPress={onRetry}
          disabled={retryDisabled}
          leftIcon={<RefreshCw size={14} color={colors.accentText} strokeWidth={2} />}
          accessibilityLabel="Retry pending changes"
          testID="pending-retry-all"
        />
      </View>

      {entries.length === 0 ? (
        <View style={styles.emptyWrap}>
          <EmptyState
            icon={<Inbox size={40} color={colors.muted} />}
            title="Nothing to sync"
            subtitle="Edits made while offline will appear here."
          />
        </View>
      ) : (
        <View style={styles.scroll}>
          {entries.map((entry) => (
            <PendingRow
              key={entry.id}
              entry={entry}
              onDiscard={() => confirmDiscard(entry, onDiscard)}
            />
          ))}
        </View>
      )}
    </Sheet>
  );
}

function confirmDiscard(
  entry: PendingWrite,
  onDiscard: (id: string) => void,
): void {
  // Discarding loses the user's offline work permanently. The Alert
  // handles the same family of risks the Delete-show flow does (a
  // mistap on a small target shouldn't drop user data).
  const label = MUTATION_LABEL[entry.mutation] ?? entry.mutation;
  Alert.alert(
    'Discard pending change?',
    `This permanently drops "${label}". The change won't be saved when you reconnect.`,
    [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => onDiscard(entry.id),
      },
    ],
  );
}

function errorText(entry: PendingWrite, lastError: string): string {
  const reason = toUserMessage(new Error(lastError), 'Something went wrong on our side.');
  return entry.refused ? `Couldn't be saved: ${reason}` : reason;
}

function PendingRow({
  entry,
  onDiscard,
}: {
  entry: PendingWrite;
  onDiscard: () => void;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const label = MUTATION_LABEL[entry.mutation] ?? entry.mutation;
  const when = formatRelative(new Date(entry.createdAt));
  return (
    <View
      style={[
        styles.row,
        { backgroundColor: colors.surface },
      ]}
    >
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, { color: colors.ink }]} numberOfLines={1}>
          {label}
        </Text>
        <Text style={[styles.rowMeta, { color: colors.muted }]} numberOfLines={1}>
          Queued {when}
          {entry.attempts > 0 ? ` · ${entry.attempts} attempt${entry.attempts === 1 ? '' : 's'}` : ''}
        </Text>
        {entry.lastError ? (
          <Text
            style={[styles.rowError, { color: colors.danger }]}
            numberOfLines={3}
          >
            {errorText(entry, entry.lastError)}
          </Text>
        ) : null}
      </View>
      <Button
        label="Discard"
        variant="ghost"
        size="sm"
        danger
        onPress={onDiscard}
        accessibilityLabel="Discard pending change"
      />
    </View>
  );
}

function formatRelative(d: Date): string {
  const diffMs = Date.now() - d.getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return 'just now';
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 16,
    gap: 12,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontFamily: 'Figtree 800',
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
  subtitle: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    marginTop: 2,
  },
  scroll: {
    paddingHorizontal: 16,
    paddingBottom: 32,
    gap: 8,
  },
  emptyWrap: {
    minHeight: 200,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingLeft: 16,
    paddingRight: 8,
    borderRadius: RADII.md,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowLabel: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.body.fontSize,
  },
  rowMeta: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    marginTop: 2,
  },
  rowError: {
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    marginTop: 4,
  },
});
