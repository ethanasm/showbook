/**
 * Action sheet for an upcoming-announcement row, on Discover, Map and the
 * venue and artist pages. On Discover it opens from a tap or a long-press on
 * the row, and holds the artist and venue links the row leaves out; Watch is the only action that also sits
 * inline on the row.
 *
 * Datebook: a header (date tile, title, "Concert at <venue>",
 * date line, Close), then 56pt action rows with a 40pt icon disc. The sheet
 * fits its content (`Sheet` `fit`): on iPad the centred form sheet has no
 * blank band under the last row, and past 90% / 80% of the window (large
 * text on a short phone) the body scrolls.
 *
 * The sheet is callback-driven: parents own the watch toggle
 * (`useToggleWatch`) and the navigate-to-add-form path (Discover may detour
 * through `PickPerformanceDateSheet` for multi-night runs first), so this
 * component only renders the menu and dismisses itself after each action.
 */

import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { isTicketmasterUrl, SHOW_STATE_ACTIONS } from '@showbook/shared';
import { Check, ExternalLink, Eye, MapPin, MicVocal, Ticket, X } from '@/lib/icons';

import { Sheet } from './Sheet';
import { TicketmasterMark } from './BrandIcons';
import { watchActionLabel } from './discover/WatchButton';
import { DateTile } from './design-system/DateTile';
import { useTheme, type Kind } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { useFeedback } from '@/lib/feedback';
import { hapticSelection } from '@/lib/haptics';

export interface UpcomingAnnouncementSheetHeader {
  title: string;
  /** "Concert at The Echo, Los Angeles". */
  subtitle: string;
  /** "Fri, Dec 11, on sale since Nov 30". */
  detail: string;
  kind: Kind;
  /** ISO calendar date for the tile. */
  date: string;
}

export interface UpcomingAnnouncementActionSheetProps {
  open: boolean;
  onClose: () => void;
  /**
   * When false, the watch action is hidden (e.g. non-watchable kinds
   * like generic-event). The caller already gates the row's tap
   * affordance, but the sheet defends in depth.
   */
  canWatch: boolean;
  isWatching: boolean;
  /** Watch asks which performance first. */
  listed?: boolean;
  /**
   * Set once the user has tickets for this show (or has been): the sheet
   * then opens that show in place of the watch and mark-as-ticketed rows.
   */
  onOpenSavedShow?: () => void;
  /** Ticket URL — when null, the "Buy tickets" row is omitted. */
  ticketUrl: string | null | undefined;
  /** Discover: the artist's and the venue's own pages. */
  onOpenArtist?: () => void;
  onOpenVenue?: () => void;
  /** Toggle the announcement's watch state. Caller wraps the hook. */
  onToggleWatch: () => void;
  /** Open the Add Show form pre-filled with this announcement. */
  onMarkTicketed: () => void;
  /**
   * Names the show at the top of the sheet. Required, so every screen that
   * opens this sheet (Discover, Map, the venue and artist pages) builds it,
   * with `announcementSheetHeader` in lib/sheet-headers.ts. Null only while
   * nothing is targeted, i.e. the sheet is closed.
   */
  header: UpcomingAnnouncementSheetHeader | null;
}

const ROW_HEIGHT = 56;
const ROW_GAP = 2;
const BODY_PADDING_TOP = 4;
const HEADER_HEIGHT = 74;

export function UpcomingAnnouncementActionSheet({
  open,
  onClose,
  canWatch,
  isWatching,
  listed = false,
  onOpenSavedShow,
  ticketUrl,
  onToggleWatch,
  onMarkTicketed,
  onOpenArtist,
  onOpenVenue,
  header,
}: UpcomingAnnouncementActionSheetProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { showToast } = useFeedback();

  const handleToggleWatch = (): void => {
    void hapticSelection();
    onClose();
    onToggleWatch();
  };

  const handleMarkTicketed = (): void => {
    void hapticSelection();
    onClose();
    onMarkTicketed();
  };

  const handleOpenSavedShow = (): void => {
    void hapticSelection();
    onClose();
    onOpenSavedShow?.();
  };

  const leaveTo = (go: () => void) => (): void => {
    void hapticSelection();
    onClose();
    go();
  };

  const onTicketmaster = isTicketmasterUrl(ticketUrl);
  const handleOpenTickets = (): void => {
    if (!ticketUrl) return;
    void hapticSelection();
    onClose();
    Linking.openURL(ticketUrl).catch(() => {
      showToast({ kind: 'error', text: onTicketmaster ? "Couldn't open Ticketmaster." : "Couldn't open the ticket page." });
    });
  };

  // First-frame estimate only; the sheet measures the body after that.
  const rowCount = (canWatch && !onOpenSavedShow ? 1 : 0) + 1 + [ticketUrl, onOpenArtist, onOpenVenue].filter(Boolean).length;
  const estimatedBodyHeight =
    BODY_PADDING_TOP +
    (header ? HEADER_HEIGHT : 0) +
    rowCount * ROW_HEIGHT +
    (rowCount - 1) * ROW_GAP;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      fit
      estimatedContentHeight={estimatedBodyHeight}
      bodyStyle={styles.body}
      bodyTestID="announcement-action-sheet-body"
    >
      {header ? (
        <View style={styles.header}>
          <DateTile date={header.date} kind={header.kind} size="sm" />
          <View style={styles.headerText}>
            <Text
              style={[styles.headerTitle, { color: colors.ink }]}
              testID="announcement-action-title"
            >
              {header.title}
            </Text>
            <Text style={[styles.headerSub, { color: colors.muted }]}>
              {header.subtitle}
            </Text>
            <Text style={[styles.headerDetail, { color: colors.muted }]}>
              {header.detail}
            </Text>
          </View>
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close"
            testID="announcement-action-close"
            style={({ pressed }) => [
              styles.close,
              { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
            ]}
          >
            <X size={20} color={colors.ink} strokeWidth={2} />
          </Pressable>
        </View>
      ) : null}
      {canWatch && !onOpenSavedShow ? (
        <ActionRow
          icon={
            isWatching ? (
              <Check size={20} color={colors.accentText} strokeWidth={2} />
            ) : (
              <Eye size={20} color={colors.bg} strokeWidth={2} />
            )
          }
          iconBackground={isWatching ? colors.accent : colors.ink}
          label={watchActionLabel(isWatching, listed)}
          onPress={handleToggleWatch}
          testID="announcement-action-watch"
        />
      ) : null}
      {onOpenSavedShow ? (
        <ActionRow
          icon={<Ticket size={20} color={colors.ink} strokeWidth={2} />}
          label="Open your show"
          onPress={handleOpenSavedShow}
          testID="announcement-action-open-show"
        />
      ) : (
        <ActionRow
          icon={<Ticket size={20} color={colors.ink} strokeWidth={2} />}
          label={SHOW_STATE_ACTIONS.ticketed}
          onPress={handleMarkTicketed}
          testID="announcement-action-ticketed"
        />
      )}
      {ticketUrl ? (
        <ActionRow
          icon={
            onTicketmaster ? (
              <TicketmasterMark size={20} />
            ) : (
              <ExternalLink size={20} color={colors.ink} strokeWidth={2} />
            )
          }
          label={onTicketmaster ? 'Buy tickets on Ticketmaster' : 'Buy tickets'}
          onPress={handleOpenTickets}
          testID="announcement-action-buy-tickets"
        />
      ) : null}
      {onOpenArtist ? (
        <ActionRow
          icon={<MicVocal size={20} color={colors.ink} strokeWidth={2} />}
          label="Go to artist"
          onPress={leaveTo(onOpenArtist)}
          testID="announcement-action-artist"
        />
      ) : null}
      {onOpenVenue ? (
        <ActionRow
          icon={<MapPin size={20} color={colors.ink} strokeWidth={2} />}
          label="Go to venue"
          onPress={leaveTo(onOpenVenue)}
          testID="announcement-action-venue"
        />
      ) : null}
    </Sheet>
  );
}

function ActionRow({
  icon,
  iconBackground,
  label,
  onPress,
  testID,
}: {
  icon: React.ReactNode;
  iconBackground?: string;
  label: string;
  onPress: () => void;
  testID?: string;
}): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        pressed && { backgroundColor: colors.surfaceHover },
      ]}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
    >
      <View style={[styles.iconDisc, { backgroundColor: iconBackground ?? colors.surfaceRaised }]}>
        {icon}
      </View>
      <Text style={[styles.label, { color: colors.ink }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 12,
    paddingTop: BODY_PADDING_TOP,
    gap: ROW_GAP,
  },
  header: {
    minHeight: HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 4,
    paddingBottom: 12,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
  },
  headerTitle: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
  headerSub: {
    ...TYPE_RAMP.bodySmall,
  },
  headerDetail: {
    fontFamily: TYPE_RAMP.bodySmall.fontFamily,
    fontSize: 14,
    lineHeight: 19,
  },
  close: {
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  row: {
    minHeight: ROW_HEIGHT,
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 4,
    borderRadius: RADII.sm,
  },
  iconDisc: {
    width: 40,
    height: 40,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  label: {
    flex: 1,
    fontFamily: 'Figtree 700',
    fontSize: 16,
  },
});
