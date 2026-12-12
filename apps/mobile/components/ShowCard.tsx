/**
 * ShowCard — primary list-row component for showing a show entry.
 *
 * Datebook row (comfortable): a filled `surface` row, radius `md`, with the
 * date as a kind-tinted tile flush on the left (`kindTint` behind
 * `kindInk`), then kind + state tags, headliner and venue.
 *
 * Compact (Density): no surface fill, a hairline `rule` under each row, and
 * a 3px left bar that encodes state, since compact drops the state tag:
 *     ticketed → accent, watching → kindColor, past → rule.
 *
 * When the row has a long-press action sheet (`onLongPress`), it also shows
 * a `MoreButton` ("More actions for <headliner>") that opens the same sheet
 * — the one icon button Datebook allows on a row. Rows without a sheet
 * (artist / venue detail) keep the push-navigation chevron instead.
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, Linking } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { hapticImpactMedium, hapticSelection } from '@/lib/haptics';
import { useFeedback } from '@/lib/feedback';
import { rowAccessibilityLabel } from '@/lib/sheet-headers';
import { KindBadge } from './KindBadge';
import { StateChip } from './StateChip';
import { RemoteImage } from './design-system/RemoteImage';
import { MoreButton } from './design-system/MoreButton';
import { TicketmasterMark } from './BrandIcons';
import type { Kind, ShowState } from '@/lib/theme';

export interface ShowCardShow {
  id: string;
  kind: Kind;
  state: ShowState;
  headliner: string;
  venue: string;
  city?: string | null;
  month: string; // e.g. 'AUG'
  day: string; // e.g. '15'
  dow: string; // e.g. 'FRI'
  year: string; // e.g. '2025'
  /**
   * The calendar date (YYYY-MM-DD) the tile parts come from, or null for a
   * date to be announced. Read for the row's screen-reader label and the
   * action sheet's header.
   */
  date: string | null;
  seat?: string | null;
  price?: string | null;
  /**
   * Optional headliner artwork. When set, a 32pt circular avatar
   * renders between the date block and the content column — the
   * Home tab opts in to add a face to every row; legacy callers
   * (Shows tab, artist/venue detail) leave it unset and look the same.
   */
  avatarUrl?: string | null;
  /**
   * Optional auth headers for `avatarUrl`. Required when the URL points
   * at a session-gated proxy like `/api/show-cover/<id>` — the Bearer
   * token rides along so expo-image can load it. Direct CDN URLs (TM /
   * Spotify) leave this unset.
   */
  avatarHeaders?: Record<string, string>;
  /**
   * When set on a watching/ticketed row with no action sheet, a Ticket
   * icon button renders before the chevron so the user can jump straight
   * to the listing. Rows with a sheet get "Get tickets" in the sheet
   * instead (the caller passes the URL to ShowActionSheet).
   */
  ticketUrl?: string | null;
}

/**
 * Datebook status line ("Ticketed · in 45 days", "Went · 6 weeks ago"),
 * from `rowStatus` in lib/shows-timeline.ts. When a row passes one, the
 * comfortable layout drops its kind / state badge row: the kind is the date
 * tile's tint and the state is this line.
 */
export interface ShowCardStatus {
  label: string;
  tone: 'positive' | 'muted';
  detail: string;
}

export interface ShowCardProps {
  show: ShowCardShow;
  /** Optional status line under the venue; see `ShowCardStatus`. */
  status?: ShowCardStatus;
  onPress?: () => void;
  onLongPress?: () => void;
  compact?: boolean;
  /**
   * Split-view sidebar rows pass a boolean: a defined value means the
   * row selects in place (the push-navigation chevron is suppressed),
   * and `true` paints the raised-surface selection highlight. Phone
   * rows leave this unset and keep the chevron.
   */
  selected?: boolean;
  /**
   * Optional testID applied to the row's root Pressable. The Shows tab
   * passes `show-card-row-${index}` so Maestro flows can tap into the
   * first row (`show-card-row-0`); leave unset elsewhere.
   */
  testID?: string;
}

const KIND_LABEL: Record<string, string> = {
  concert: 'Concert',
  theatre: 'Theatre',
  comedy: 'Comedy',
  festival: 'Festival',
  film: 'Film',
  unknown: 'Show',
};

const ROW_A11Y_ACTIONS = [{ name: 'longpress', label: 'More actions' }];

export function ShowCard({
  show,
  status,
  onPress,
  onLongPress,
  compact = false,
  selected,
  testID,
}: ShowCardProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const { showToast } = useFeedback();

  // Split-view sidebar row (tablet): selection replaces push-navigation,
  // and the type scales up a notch — the row sits in a wide window
  // viewed at iPad distance, where the phone sizes read too small.
  const sidebarRow = selected !== undefined;

  // Left edge bar color
  const barColor =
    show.state === 'ticketed'
      ? colors.accent
      : show.state === 'watching'
        ? tokens.kindColor(show.kind)
        : colors.rule;

  const tint = tokens.kindTint(show.kind);
  const tintInk = tokens.kindInk(show.kind);
  const fireLongPress = onLongPress
    ? () => {
        void hapticImpactMedium();
        onLongPress();
      }
    : undefined;

  // Rows with an action sheet move the Ticketmaster jump into it ("Get
  // tickets"), leaving MoreButton as the row's only icon button.
  const showTicketAction =
    !fireLongPress &&
    Boolean(show.ticketUrl) &&
    (show.state === 'watching' || show.state === 'ticketed');

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      onLongPress={fireLongPress}
      delayLongPress={300}
      // One accessible element, labelled like HomeShowRow: title, date, place.
      accessibilityRole="button"
      accessibilityLabel={rowAccessibilityLabel({
        title: show.headliner,
        date: show.date,
        venueName: show.venue,
        city: show.city,
      })}
      accessibilityState={selected === undefined ? undefined : { selected }}
      // An accessible row hides its children from VoiceOver, MoreButton
      // included, so the sheet is also offered as a row action.
      accessibilityActions={onLongPress ? ROW_A11Y_ACTIONS : undefined}
      onAccessibilityAction={
        onLongPress
          ? (e) => {
              if (e.nativeEvent.actionName === 'longpress') onLongPress();
            }
          : undefined
      }
      style={({ pressed }) => [
        styles.container,
        compact ? styles.compact : styles.card,
        { backgroundColor: compact ? 'transparent' : colors.surface },
        compact && { borderBottomColor: colors.rule },
        selected && { backgroundColor: colors.surfaceHover },
        pressed && !compact && { backgroundColor: colors.surfaceHover },
        pressed && compact && styles.pressed,
      ]}
    >
      {/* Compact: 3px left edge state bar (the state tag is dropped). */}
      {compact ? <View style={[styles.stateBar, { backgroundColor: barColor }]} /> : null}

      {/* Date. Comfortable: a kind-tinted tile flush with the row's left
          edge (month / day / weekday / year). Compact: plain month + a
          shrunk day so the row collapses height-wise. */}
      {compact ? (
        <View style={styles.dateBlock}>
          <Text style={[styles.dateMonth, { color: colors.muted }]}>{show.month}</Text>
          <Text style={[styles.dateDayCompact, { color: colors.ink }]}>{show.day}</Text>
        </View>
      ) : (
        <View
          style={[styles.dateTile, { backgroundColor: tint }]}
          // With a status line the kind is only the tile's tint, so name it
          // for screen readers.
          accessible={status ? true : undefined}
          accessibilityLabel={
            status
              ? `${KIND_LABEL[show.kind] ?? show.kind}, ${show.dow} ${show.month} ${show.day}`.trim()
              : undefined
          }
        >
          <Text style={[styles.dateMonth, { color: tintInk }]}>{show.month}</Text>
          <Text style={[styles.dateDay, { color: tintInk }]}>{show.day}</Text>
          <Text style={[styles.dateDow, { color: tintInk }]}>{show.dow}</Text>
          {show.year ? (
            <Text style={[styles.dateDow, { color: tintInk }]}>{show.year}</Text>
          ) : null}
        </View>
      )}

      {/* Optional headliner avatar — opt-in via `show.avatarUrl`. When the
          URL is missing the kind-coloured monogram fallback still renders,
          which is the point: every row gets a face. Hidden in compact mode:
          it's the tallest element in the row and the densest layout trades
          the decorative face for shorter rows + more headliner width. */}
      {!compact && show.avatarUrl !== undefined ? (
        <RemoteImage
          uri={show.avatarUrl}
          headers={show.avatarHeaders}
          name={show.headliner}
          kind={show.kind}
          size="thumb"
          style={styles.avatar}
        />
      ) : null}

      {/* Content column. Comfortable stacks three lines (badges → headliner
          → venue); compact collapses to two: a kind badge inline with the
          headliner, then venue. The StateChip is dropped in compact because
          the coloured left edge bar already encodes the show state. */}
      <View style={[styles.content, compact && styles.contentCompact]}>
        {compact ? (
          <View style={styles.compactHeadlineRow}>
            <KindBadge kind={show.kind} size="sm" />
            <Text
              style={[
                styles.headlinerCompact,
                sidebarRow && styles.headlinerCompactSidebar,
                { color: colors.ink },
              ]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {show.headliner}
            </Text>
          </View>
        ) : status ? (
          <Text
            style={[
              styles.headliner,
              sidebarRow && styles.headlinerSidebar,
              { color: colors.ink },
            ]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {show.headliner}
          </Text>
        ) : (
          <>
            {/* Badges row */}
            <View style={styles.badgeRow}>
              <KindBadge kind={show.kind} size="sm" />
              {show.state !== 'past' && <StateChip state={show.state} />}
            </View>

            {/* Headliner — Geist Sans (sans), NOT Fraunces */}
            <Text
              style={[
                styles.headliner,
                sidebarRow && styles.headlinerSidebar,
                { color: colors.ink },
              ]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {show.headliner}
            </Text>
          </>
        )}

        {/* Venue · city */}
        <Text
          style={[
            compact ? styles.venueCompact : styles.venue,
            sidebarRow && (compact ? styles.venueCompactSidebar : styles.venueSidebar),
            { color: colors.muted },
          ]}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {show.venue}
          {show.city ? ` · ${show.city}` : ''}
        </Text>

        {status && !compact ? (
          <Text style={[styles.status, { color: colors.muted }]} numberOfLines={1}>
            <Text
              style={[
                styles.statusLabel,
                { color: status.tone === 'positive' ? colors.positive : colors.muted },
              ]}
            >
              {status.label}
            </Text>
            {status.detail ? ` ${status.detail}` : ''}
          </Text>
        ) : null}
      </View>

      {/* Ticketmaster jump — watching/ticketed shows with a ticket URL, on
          rows with no action sheet only (artist / venue detail; Task 4.8
          moves it off those rows). */}
      {showTicketAction && show.ticketUrl ? (
        <Pressable
          onPress={() => {
            void hapticSelection();
            Linking.openURL(show.ticketUrl as string).catch(() => {
              showToast({ kind: 'error', text: "Couldn't open Ticketmaster." });
            });
          }}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Open tickets on Ticketmaster"
          testID={`show-card-tickets-${show.id}`}
          style={({ pressed }) => [
            styles.ticketAction,
            { backgroundColor: colors.surfaceRaised },
            pressed && { backgroundColor: colors.surfaceHover },
          ]}
        >
          <TicketmasterMark size={16} />
        </Pressable>
      ) : null}

      {/* More: opens the same sheet as long-press. Rows without a sheet
          keep the chevron — push-navigation affordance, dropped for
          split-view rows (selection happens in place, nothing is pushed). */}
      {onLongPress ? (
        // A tap gets MoreButton's selection haptic only; the medium impact
        // stays with the long-press.
        <MoreButton
          label={show.headliner}
          onPress={onLongPress}
          size={compact ? 'compact' : 'md'}
          style={styles.more}
        />
      ) : selected === undefined ? (
        <View style={styles.chevronContainer}>
          <ChevronRight size={16} color={colors.muted} strokeWidth={2} />
        </View>
      ) : (
        <View style={styles.endGutter} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'stretch',
    overflow: 'hidden',
  },
  card: {
    borderRadius: RADII.md,
    minHeight: 76,
  },
  compact: {
    paddingVertical: 7,
    paddingRight: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pressed: {
    opacity: 0.85,
  },
  dateTile: {
    width: 62,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginRight: 12,
    paddingVertical: 8,
  },
  stateBar: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: RADII.pill,
    marginRight: 12,
  },
  dateBlock: {
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginRight: 12,
  },
  avatar: {
    alignSelf: 'center',
    marginRight: 10,
  },
  dateMonth: {
    fontFamily: 'Geist Sans 700',
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 11 * 0.05,
  },
  dateDay: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: 22,
    lineHeight: 26,
  },
  dateDayCompact: {
    fontFamily: 'Geist Sans 700',
    fontSize: 17,
    lineHeight: 19,
  },
  dateDow: {
    fontFamily: 'Geist Sans 600',
    fontSize: 10,
    textTransform: 'uppercase',
  },
  content: {
    flex: 1,
    minWidth: 0,
    gap: 4,
    justifyContent: 'center',
    paddingVertical: 12,
  },
  contentCompact: {
    gap: 1,
    justifyContent: 'center',
    paddingVertical: 0,
  },
  compactHeadlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'nowrap',
  },
  headliner: {
    fontFamily: 'Geist Sans 700', // sans-serif per design source — NOT Fraunces
    fontSize: 16,
    lineHeight: 21,
  },
  headlinerSidebar: {
    fontSize: 17,
    lineHeight: 22,
  },
  headlinerCompact: {
    fontFamily: 'Geist Sans 700',
    fontSize: 15,
    lineHeight: 19,
    flex: 1,
    minWidth: 0,
  },
  headlinerCompactSidebar: {
    fontSize: 16,
    lineHeight: 20,
  },
  venue: {
    fontFamily: 'Geist Sans 400',
    fontSize: 13,
    lineHeight: 18,
  },
  venueSidebar: {
    fontSize: 14,
    lineHeight: 19,
  },
  venueCompact: {
    fontFamily: 'Geist Sans 400',
    fontSize: 12,
    lineHeight: 15,
  },
  venueCompactSidebar: {
    fontSize: 13,
    lineHeight: 16,
  },
  status: {
    fontFamily: 'Geist Sans 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
    fontVariant: ['tabular-nums'],
  },
  statusLabel: {
    fontFamily: 'Geist Sans 700',
  },
  chevronContainer: {
    justifyContent: 'center',
    paddingLeft: 8,
    paddingRight: 12,
  },
  endGutter: {
    width: 12,
  },
  more: {
    alignSelf: 'center',
    marginLeft: 2,
    marginRight: 2,
  },
  ticketAction: {
    alignSelf: 'center',
    width: 30,
    height: 30,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
});
