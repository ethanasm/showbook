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
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import {
  SHOW_ACTION_BODY_PADDING_TOP,
  SHOW_ACTION_ROW_HEIGHT,
  showActionBodyHeight,
  showActionRowCount,
  showsTicketsAction,
  showsWentAction,
} from '@/lib/show-action-sheet';
import { useQueryClient } from '@tanstack/react-query';
import { isTicketmasterUrl, SHOW_STATE_ACTIONS } from '@showbook/shared';
import {
  Ban,
  CheckCircle,
  CircleSlash,
  Clock,
  ExternalLink,
  ListMusic,
  MapPin,
  Music,
  Pencil,
  StickyNote,
  Ticket,
  Trash2,
  X,
} from '@/lib/icons';
import { DateTile } from './design-system/DateTile';

import { Sheet } from './Sheet';
import { useTheme, type Kind, type ShowState } from '@/lib/theme';
import { trpc } from '@/lib/trpc';
import { useFeedback } from '@/lib/feedback';
import { toUserMessage } from '@/lib/errors';
import { queuedMessage, saveOrQueue } from '@/lib/mutations';
import { useDeleteShow } from '@/lib/useDeleteShow';
import { useMarkWent } from '@/lib/useMarkWent';
import { getCacheOutbox, invalidateAllShowsLists, savedCopy } from '@/lib/cache';

export interface ShowActionSheetProps {
  open: boolean;
  onClose: () => void;
  showId: string;
  state: ShowState;
  /** The show's (first) date: "I went" is offered from that day on. */
  date: string | null;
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
  /** On the show's own page: where else to go from it. Its ticket button is on the ticket. */
  page?: {
    /** `presents`: the show is on somebody else's stage. */
    venue: { name: string; presents?: boolean; onPress: () => void };
    artist?: { name: string; onPress: () => void } | null;
    onNote: () => void;
    /** "I went", when the night has come by the venue's clock. */
    onWent?: () => void;
    onPlan?: () => void;
  };
  /** The sheet has gone, so another can open. */
  onClosed?: () => void;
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
  date,
  ticketStatus,
  popAfterDelete = false,
  onDeleted,
  onMarkTicketed,
  ticketUrl,
  header,
  page,
  onClosed,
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
  // A list only has the phone's date to go by; the page knows the venue's.
  const canMarkWent = page ? page.onWent !== undefined : showsWentAction(state, date);
  // The show's page says nothing of it to someone who has a ticket.
  const soldOutRow = !page || state === 'watching' || ticketStatus === 'sold_out';
  // The sheet fits its rows (`fit`): this estimate for the first frame, then
  // the measured body (larger text sizes make rows taller). Past 90% / 80%
  // of the window the body scrolls, so "Delete show" is always reachable.
  const estimatedBodyHeight = showActionBodyHeight(
    showActionRowCount({ state, date, ticketUrl, hasTicketStatus: ticketStatus !== undefined, extra: page ? 2 + (page.artist ? 1 : 0) + (page.onPlan ? 1 : 0) - (soldOutRow ? 0 : 1) : 0 }),
    { header: header !== undefined || page !== undefined },
  );
  const onTicketmaster = isTicketmasterUrl(ticketUrl);
  const openTickets = () => {
    onClose();
    Linking.openURL(ticketUrl as string).catch(() => {
      showToast({ kind: 'error', text: onTicketmaster ? "Couldn't open Ticketmaster." : "Couldn't open the ticket page." });
    });
  };

  const openMarkTicketed = () => {
    onClose();
    onMarkTicketed?.();
  };

  const markWent = useMarkWent();
  const deleteShow = useDeleteShow();
  const onMarkWent = () => {
    onClose();
    if (page?.onWent) page.onWent();
    else void markWent(showId);
  };

  const toggleTicketStatus = async (
    target: 'sold_out' | 'cancelled',
  ): Promise<void> => {
    // Tapping the active status clears it; otherwise set it (which also
    // replaces the other value since it's a single column).
    const next = ticketStatus === target ? null : target;
    const detailKey = [['shows', 'detail'], { input: { showId }, type: 'query' }];
    const saved = savedCopy(queryClient, detailKey);
    try {
      const outcome = await saveOrQueue({
        mutation: 'shows.setTicketStatus',
        input: { showId, status: next },
        outbox: getCacheOutbox(),
        call: (input) => utils.client.shows.setTicketStatus.mutate(input),
        optimistic: {
          snapshot: saved.snapshot,
          apply: () => {
            saved.change((prev) => {
              if (!prev || typeof prev !== 'object') return prev;
              return { ...prev, ticketStatus: next };
            });
          },
          rollback: saved.rollback,
        },
        reconcile: () => {
          invalidateAllShowsLists(queryClient, utils);
          void utils.shows.detail.invalidate({ showId });
        },
      });
      showToast({
        kind: 'success',
        text:
          outcome.status === 'queued'
            ? queuedMessage(outcome)
            : next === null
              ? 'Status cleared'
              : 'Status updated',
      });
    } catch (err) {
      showToast({ kind: 'error', text: toUserMessage(err, "Couldn't change the status") });
    } finally {
      onClose();
    }
  };

  const performDelete = async (): Promise<void> => {
    if (!(await deleteShow(showId))) return;
    onClose();
    onDeleted?.();
    if (popAfterDelete) router.replace('/(tabs)/shows');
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

  const then = (run: () => void) => () => {
    onClose();
    run();
  };
  const editRows = (
    <>
      <ActionRow
        icon={<Pencil size={18} color={colors.ink} strokeWidth={2} />}
        label={page ? 'Correct details' : 'Edit show'}
        onPress={goEdit}
        testID="action-edit-show"
      />
      <ActionRow
        icon={<ListMusic size={18} color={colors.ink} strokeWidth={2} />}
        label="Edit setlist"
        onPress={goSetlist}
      />
    </>
  );

  return (
    <Sheet
      open={open}
      onClose={onClose}
      onClosed={onClosed}
      fit
      estimatedContentHeight={estimatedBodyHeight}
      bodyStyle={styles.body}
      bodyTestID="show-action-sheet-body"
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
      {page ? (
        <Text accessibilityRole="header" style={[styles.headerTitle, styles.pageTitle, { color: colors.ink }]}>
          Show options
        </Text>
      ) : (
        editRows
      )}
      {showTickets ? (
        <ActionRow
          icon={<ExternalLink size={18} color={colors.ink} strokeWidth={2} />}
          label="Get tickets"
          accessibilityLabel={onTicketmaster ? 'Get tickets on Ticketmaster' : 'Get tickets'}
          onPress={openTickets}
          testID="action-open-tickets"
        />
      ) : null}
      {state === 'watching' ? (
        <ActionRow
          icon={<Ticket size={18} color={colors.ink} strokeWidth={2} />}
          label={SHOW_STATE_ACTIONS.ticketed}
          onPress={openMarkTicketed}
          testID="action-mark-ticketed"
        />
      ) : null}
      {canMarkWent ? (
        <ActionRow
          icon={<CheckCircle size={18} color={colors.ink} strokeWidth={2} />}
          label={SHOW_STATE_ACTIONS.past}
          onPress={onMarkWent}
          testID="action-mark-went"
        />
      ) : null}
      {page ? (
        <>
          <ActionRow
            icon={<MapPin size={18} color={colors.ink} strokeWidth={2} />}
            label={page.venue.presents ? 'Presenter' : 'Venue'}
            sub={page.venue.name}
            onPress={then(page.venue.onPress)}
            testID="action-venue"
          />
          {page.artist ? (
            <ActionRow
              icon={<Music size={18} color={colors.ink} strokeWidth={2} />}
              label="Artist"
              sub={page.artist.name}
              onPress={then(page.artist.onPress)}
              testID="action-artist"
            />
          ) : null}
          <ActionRow
            icon={<StickyNote size={18} color={colors.ink} strokeWidth={2} />}
            label="Private note"
            onPress={then(page.onNote)}
            testID="action-note"
          />
          {page.onPlan ? (
            <ActionRow
              icon={<Clock size={18} color={colors.ink} strokeWidth={2} />}
              label="Doors and entry"
              onPress={then(page.onPlan)}
              testID="action-plan"
            />
          ) : null}
          {editRows}
        </>
      ) : null}
      {ticketStatus !== undefined ? (
        <>
          {soldOutRow ? (
            <ActionRow
              icon={<CircleSlash size={18} color={colors.ink} strokeWidth={2} />}
              label={ticketStatus === 'sold_out' ? 'Clear sold out' : 'Mark sold out'}
              onPress={() => void toggleTicketStatus('sold_out')}
              testID="action-mark-sold-out"
            />
          ) : null}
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
    </Sheet>
  );
}

function ActionRow({
  icon,
  label,
  sub,
  onPress,
  danger = false,
  disabled = false,
  testID,
  accessibilityLabel,
}: {
  icon: React.ReactNode;
  label: string;
  sub?: string;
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
      accessibilityLabel={accessibilityLabel ?? (sub ? `${label}, ${sub}` : label)}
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
      {sub ? (
        <Text style={[styles.rowSub, { color: colors.muted }]} numberOfLines={1}>
          {sub}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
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
  pageTitle: {
    minHeight: 48,
    paddingHorizontal: 4,
    paddingTop: 10,
    marginBottom: 2,
  },
  rowSub: {
    ...TYPE_RAMP.bodySmall,
    flex: 1,
    textAlign: 'right',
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
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: TYPE_RAMP.body.lineHeight,
  },
});
