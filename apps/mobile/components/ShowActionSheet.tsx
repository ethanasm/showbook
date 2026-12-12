/**
 * Action sheet shown via long-press on a ShowCard or the more-menu on
 * ShowDetail. Lives outside `app/show/[id].tsx` so list screens (Home,
 * Shows, Artist, Venue) can mount it on long-press without pulling in
 * the detail screen.
 *
 * The `MarkTicketedSheet` is owned by the parent screen — Home / Shows
 * mount the action sheet conditionally on `actionSheetFor`, which would
 * unmount any child sheet the moment "I have tickets" called
 * `onClose()`. The parent renders MarkTicketedSheet directly and we
 * fire `onMarkTicketed` here so its lifecycle is independent.
 *
 * Mutations route through `runOptimisticMutation` + the shared SQLite
 * outbox so a network failure leaves a retryable row in
 * `pending_writes` instead of vanishing with a toast. Delete is
 * confirmed via `Alert.alert` because it's irreversible — the prior
 * "tap again to confirm" pattern is too easy to fat-finger and
 * vulnerable to a tap-jacking overlay timing attack.
 */

import React from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import {
  SHOW_ACTION_BODY_PADDING_TOP,
  SHOW_ACTION_ROW_HEIGHT,
  showActionBodyHeight,
  showActionRowCount,
  showsTicketsAction,
} from '@/lib/show-action-sheet';
import { useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  CheckCircle,
  ExternalLink,
  ListMusic,
  Pencil,
  Ticket,
  Trash2,
  X,
  XOctagon,
} from 'lucide-react-native';
import { DateTile } from './design-system/DateTile';

import { Sheet } from './Sheet';
import { useTheme, type Kind, type ShowState } from '@/lib/theme';
import { trpc } from '@/lib/trpc';
import { useFeedback } from '@/lib/feedback';
import { runOptimisticMutation } from '@/lib/mutations';
import { getCacheOutbox, invalidateAllShowsLists } from '@/lib/cache';

export interface ShowActionSheetProps {
  open: boolean;
  onClose: () => void;
  showId: string;
  state: ShowState;
  /**
   * Current manual ticket-status override. Pass it (including `null`) to
   * surface the Mark sold out / Mark cancelled toggle rows — done on the
   * show-detail screen. Omit on list long-press where the value isn't to
   * hand, so the rows stay hidden.
   */
  ticketStatus?: 'sold_out' | 'cancelled' | null;
  /** When true, popping the show after delete returns to /(tabs)/shows. */
  popAfterDelete?: boolean;
  /**
   * Fires after a successful delete, once the sheet has closed. The
   * tablet split view uses this to clear the detail-pane selection
   * instead of popping the router.
   */
  onDeleted?: () => void;
  /**
   * Fires when the user picks "I have tickets". The parent is responsible
   * for rendering the `MarkTicketedSheet` — see the file header for why.
   */
  onMarkTicketed?: () => void;
  /**
   * The show's ticket listing (Ticketmaster etc.). On a watching or
   * ticketed show this adds a "Get tickets" row — the action that used to
   * be an icon button on the list row (Datebook allows one icon button per
   * row, the MoreButton that opens this sheet).
   */
  ticketUrl?: string | null;
  /**
   * Optional Datebook header naming the show: its date tile, title and a
   * "venue, date" line, with a Close button. List screens pass it so the
   * sheet says which row it is acting on; omit it to keep the rows only.
   */
  header?: ShowActionSheetHeader;
}

export interface ShowActionSheetHeader {
  title: string;
  /** "The Castro Theatre, Sun Feb 7". */
  subtitle: string;
  date: string | null;
  kind: Kind;
}

export function ShowActionSheet({
  open,
  onClose,
  showId,
  state,
  ticketStatus,
  popAfterDelete = false,
  onDeleted,
  onMarkTicketed,
  ticketUrl,
  header,
}: ShowActionSheetProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { showToast } = useFeedback();

  const goEdit = () => {
    onClose();
    router.push(`/show/${showId}/edit`);
  };
  const goSetlist = () => {
    onClose();
    router.push(`/show/${showId}/setlist`);
  };

  const showTickets = showsTicketsAction(ticketUrl, state);
  // Fit the sheet to its rows: an estimate first, then the measured body
  // (larger text sizes make rows taller). Past 90% / 80% of the window the
  // body scrolls, so "Delete show" is always reachable.
  const estimatedBodyHeight = showActionBodyHeight(
    showActionRowCount({ state, ticketUrl, hasTicketStatus: ticketStatus !== undefined }),
    { header: header !== undefined },
  );
  const [measuredBodyHeight, setMeasuredBodyHeight] = React.useState<number | null>(null);
  const bodyHeight = measuredBodyHeight ?? estimatedBodyHeight;
  const openTickets = () => {
    onClose();
    Linking.openURL(ticketUrl as string).catch(() => {
      showToast({ kind: 'error', text: "Couldn't open Ticketmaster." });
    });
  };

  const openMarkTicketed = () => {
    onClose();
    onMarkTicketed?.();
  };

  const markWatched = async (): Promise<void> => {
    if (state === 'past') {
      showToast({ kind: 'info', text: 'Already marked as watched' });
      onClose();
      return;
    }
    const detailKey = [['shows', 'detail'], { input: { showId }, type: 'query' }];
    try {
      await runOptimisticMutation({
        mutation: 'shows.updateState',
        input: { showId, newState: 'past' as const },
        outbox: getCacheOutbox(),
        call: (input) => utils.client.shows.updateState.mutate(input),
        optimistic: {
          snapshot: () => queryClient.getQueryData(detailKey),
          apply: () => {
            queryClient.setQueryData(detailKey, (prev: unknown) => {
              if (!prev || typeof prev !== 'object') return prev;
              return { ...prev, state: 'past' };
            });
          },
          rollback: (snap) => queryClient.setQueryData(detailKey, snap),
        },
        reconcile: () => {
          invalidateAllShowsLists(queryClient, utils);
          void utils.shows.detail.invalidate({ showId });
        },
      });
      showToast({ kind: 'success', text: 'Marked as watched' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed';
      showToast({ kind: 'error', text: message });
    } finally {
      onClose();
    }
  };

  const toggleTicketStatus = async (
    target: 'sold_out' | 'cancelled',
  ): Promise<void> => {
    // Tapping the active status clears it; otherwise set it (which also
    // replaces the other value since it's a single column).
    const next = ticketStatus === target ? null : target;
    const detailKey = [['shows', 'detail'], { input: { showId }, type: 'query' }];
    try {
      await runOptimisticMutation({
        mutation: 'shows.setTicketStatus',
        input: { showId, status: next },
        outbox: getCacheOutbox(),
        call: (input) => utils.client.shows.setTicketStatus.mutate(input),
        optimistic: {
          snapshot: () => queryClient.getQueryData(detailKey),
          apply: () => {
            queryClient.setQueryData(detailKey, (prev: unknown) => {
              if (!prev || typeof prev !== 'object') return prev;
              return { ...prev, ticketStatus: next };
            });
          },
          rollback: (snap) => queryClient.setQueryData(detailKey, snap),
        },
        reconcile: () => {
          invalidateAllShowsLists(queryClient, utils);
          void utils.shows.detail.invalidate({ showId });
        },
      });
      showToast({
        kind: 'success',
        text: next === null ? 'Status cleared' : 'Status updated',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed';
      showToast({ kind: 'error', text: message });
    } finally {
      onClose();
    }
  };

  const performDelete = async (): Promise<void> => {
    try {
      await runOptimisticMutation({
        mutation: 'shows.delete',
        input: { showId },
        outbox: getCacheOutbox(),
        call: (input) => utils.client.shows.delete.mutate(input),
        reconcile: () => {
          invalidateAllShowsLists(queryClient, utils);
        },
      });
      showToast({ kind: 'success', text: 'Show deleted' });
      onClose();
      onDeleted?.();
      if (popAfterDelete) router.replace('/(tabs)/shows');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed';
      showToast({ kind: 'error', text: message });
    }
  };

  const askDelete = () => {
    Alert.alert(
      'Delete show?',
      'This removes the show, its setlists, and any tagged media. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => void performDelete(),
        },
      ],
    );
  };

  return (
    <Sheet open={open} onClose={onClose} contentHeight={bodyHeight}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.body}
        bounces={false}
        showsVerticalScrollIndicator={false}
        onContentSizeChange={(_w, h) => {
          if (h > 0 && Math.abs(h - bodyHeight) >= 1) setMeasuredBodyHeight(h);
        }}
        testID="show-action-sheet-body"
      >
        {header ? (
          <View style={styles.header}>
            <DateTile date={header.date} kind={header.kind} size="sm" tbd={!header.date} />
            <View style={styles.headerText}>
              <Text
                style={[styles.headerTitle, { color: colors.ink }]}
                numberOfLines={1}
                testID="show-action-sheet-title"
                accessibilityRole="header"
              >
                {header.title}
              </Text>
              <Text style={[styles.headerSub, { color: colors.muted }]} numberOfLines={1}>
                {header.subtitle}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
              testID="show-action-sheet-close"
              style={({ pressed }) => [
                styles.close,
                { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
              ]}
            >
              <X size={20} color={colors.ink} strokeWidth={2} />
            </Pressable>
          </View>
        ) : null}
        <ActionRow
          icon={<Pencil size={18} color={colors.ink} strokeWidth={2} />}
          label="Edit show"
          onPress={goEdit}
        />
        <ActionRow
          icon={<ListMusic size={18} color={colors.ink} strokeWidth={2} />}
          label="Edit setlist"
          onPress={goSetlist}
        />
        {showTickets ? (
          <ActionRow
            icon={<ExternalLink size={18} color={colors.ink} strokeWidth={2} />}
            label="Get tickets"
            accessibilityLabel="Get tickets on Ticketmaster"
            onPress={openTickets}
            testID="action-open-tickets"
          />
        ) : null}
        {state === 'watching' ? (
          <ActionRow
            icon={<Ticket size={18} color={colors.ink} strokeWidth={2} />}
            label="I have tickets"
            onPress={openMarkTicketed}
            testID="action-mark-ticketed"
          />
        ) : null}
        {state === 'ticketed' ? (
          <ActionRow
            icon={<CheckCircle size={18} color={colors.ink} strokeWidth={2} />}
            label="Mark as watched"
            onPress={() => void markWatched()}
            testID="action-mark-watched"
          />
        ) : null}
        {ticketStatus !== undefined ? (
          <>
            <ActionRow
              icon={<XOctagon size={18} color={colors.ink} strokeWidth={2} />}
              label={
                ticketStatus === 'sold_out' ? 'Clear sold out' : 'Mark sold out'
              }
              onPress={() => void toggleTicketStatus('sold_out')}
              testID="action-mark-sold-out"
            />
            <ActionRow
              icon={<Ban size={18} color={colors.ink} strokeWidth={2} />}
              label={
                ticketStatus === 'cancelled'
                  ? 'Clear cancelled'
                  : 'Mark cancelled'
              }
              onPress={() => void toggleTicketStatus('cancelled')}
              testID="action-mark-cancelled"
            />
          </>
        ) : null}
        <ActionRow
          icon={<Trash2 size={18} color={colors.danger} strokeWidth={2} />}
          label="Delete show"
          onPress={askDelete}
          danger
        />
      </ScrollView>
    </Sheet>
  );
}

function ActionRow({
  icon,
  label,
  onPress,
  danger = false,
  disabled = false,
  testID,
  accessibilityLabel,
}: {
  icon: React.ReactNode;
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
  testID?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.row,
        { opacity: disabled ? 0.4 : 1 },
        pressed && { backgroundColor: colors.surfaceHover },
      ]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      testID={testID}
    >
      <View style={[styles.disc, { backgroundColor: colors.surfaceRaised }]}>{icon}</View>
      <Text
        style={[
          styles.label,
          { color: danger ? colors.danger : colors.ink },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  body: {
    paddingHorizontal: 12,
    paddingTop: SHOW_ACTION_BODY_PADDING_TOP,
  },
  // 6 + 36pt disc + 6 = 48pt: SHOW_ACTION_ROW_HEIGHT. Datebook rows sit
  // on the float surface with no rules between them.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: SHOW_ACTION_ROW_HEIGHT,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: RADII.sm,
  },
  disc: {
    width: 36,
    height: 36,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // SHOW_ACTION_HEADER_HEIGHT: a 48pt row plus 12 below.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 4,
    marginBottom: 12,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
  },
  headerTitle: {
    ...TYPE_RAMP.sectionTitle,
    fontFamily: 'Figtree 800',
    letterSpacing: TYPE_RAMP.sectionTitle.fontSize * -0.02,
  },
  headerSub: {
    ...TYPE_RAMP.bodySmall,
  },
  close: {
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontFamily: 'Geist Sans 600',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: TYPE_RAMP.body.lineHeight,
  },
});
