/**
 * Show detail chrome in the Datebook design (Task 4.3).
 *
 * - `ShowTicketHeader`: the full yellow ticket shown above Overview (and,
 *   in the two-column iPad layout, in the left column on every tab).
 *   Back and More sit in the ticket's top row; kind and state tags, the
 *   title, date, venue link and tour fill the body; the stub under the
 *   perforation counts down to the show or back from it.
 * - `ShowCollapsedHeader`: the short yellow bar used above Setlist, Media
 *   and Notes on phones and in the centred iPad column.
 * - `ShowActionBar`: the state action (I have tickets / Mark attended),
 *   Tickets and Edit. A bottom bar on phones, inline under the ticket in
 *   the two-column layout.
 *
 * Everything on the ticket is drawn in `accentText` on `accent`, in both
 * themes, like the Home ticket.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Check, ChevronLeft, MoreHorizontal, Pencil, Ticket as TicketIcon } from '@/lib/icons';
import { getHeadliner, isVenuePlaceholder, SHOW_STATE_LABELS } from '@showbook/shared';

import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { ticketDateLine, ticketStub, withAlpha } from '@/lib/show-detail-layout';
import { Ticket } from '../design-system';

export interface ShowHeaderShow {
  id: string;
  kind: string;
  state: 'past' | 'ticketed' | 'watching';
  ticketStatus?: 'sold_out' | 'cancelled' | null;
  date: string | null;
  endDate: string | null;
  /** HH:MM at the venue, once a listed performance was chosen. */
  showTime?: string | null;
  tourName: string | null;
  productionName: string | null;
  venue: { id: string; name: string; city: string | null };
  showPerformers: { role: string; sortOrder: number; performer: { name: string } }[];
}

const KIND_LABEL: Record<string, string> = {
  concert: 'Concert',
  theatre: 'Theatre',
  comedy: 'Comedy',
  festival: 'Festival',
  film: 'Film',
  sports: 'Sports',
  unknown: 'Show',
};

export function showTitle(show: ShowHeaderShow): string {
  const resolved = getHeadliner(show as unknown as Parameters<typeof getHeadliner>[0]);
  return resolved === 'Unknown Artist' ? 'Untitled' : resolved;
}

function useTicketColors() {
  const { colors } = useTheme().tokens;
  return {
    ink: colors.accentText,
    wash: withAlpha(colors.accentText, 0.1),
    washPressed: withAlpha(colors.accentText, 0.18),
    fill: colors.accent,
  };
}

function TicketDisc({
  label,
  onPress,
  children,
  testID,
}: {
  label: string;
  onPress: () => void;
  children: React.ReactNode;
  testID?: string;
}): React.JSX.Element {
  const c = useTicketColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={({ pressed }) => [styles.disc, { backgroundColor: pressed ? c.washPressed : c.wash }]}
    >
      {children}
    </Pressable>
  );
}

function TicketTag({ label, testID }: { label: string; testID?: string }): React.JSX.Element {
  const c = useTicketColors();
  return (
    <View testID={testID} style={[styles.tag, { backgroundColor: c.wash }]}>
      <Text style={[styles.tagText, { color: c.ink }]}>{label}</Text>
    </View>
  );
}

function stateTag(show: ShowHeaderShow, isPast: boolean): { label: string; testID?: string } {
  if (isPast || show.state === 'past') return { label: SHOW_STATE_LABELS.past, testID: 'went-badge' };
  return { label: SHOW_STATE_LABELS[show.state] };
}

export interface ShowTicketHeaderProps {
  show: ShowHeaderShow;
  isPast: boolean;
  onBack?: () => void;
  onMore?: () => void;
  /** Top safe-area padding when the ticket runs to the top edge. */
  topInset?: number;
  /** `flush`: square top corners, for a ticket that bleeds under the status bar. */
  shape?: 'flush' | 'card';
  /** Colour behind the ticket, for the notches. */
  notchColor?: string;
}

export function ShowTicketHeader({
  show,
  isPast,
  onBack,
  onMore,
  topInset = 0,
  shape = 'flush',
  notchColor,
}: ShowTicketHeaderProps): React.JSX.Element {
  const router = useRouter();
  const c = useTicketColors();
  const title = showTitle(show);
  const city = isVenuePlaceholder(show.venue.city) ? null : show.venue.city;
  const venueKnown = !isVenuePlaceholder(show.venue.name);
  const stub = ticketStub(show.date, show.endDate, isPast);
  const state = stateTag(show, isPast);
  const openVenue = () => router.push(`/venues/${show.venue.id}`);

  return (
    <Ticket
      testID="show-tabs-header"
      notchColor={notchColor}
      insetNotches={shape === 'flush'}
      style={shape === 'flush' ? styles.flush : undefined}
      body={
        <View style={{ paddingTop: topInset, gap: 12 }}>
          <View style={styles.chromeRow}>
            {onBack ? (
              <TicketDisc label="Back" onPress={onBack}>
                <ChevronLeft size={22} color={c.ink} strokeWidth={2.2} />
              </TicketDisc>
            ) : (
              <View style={styles.discSpacer} />
            )}
            {onMore ? (
              <TicketDisc label="More actions" onPress={onMore} testID="show-detail-more">
                <MoreHorizontal size={20} color={c.ink} strokeWidth={2.4} />
              </TicketDisc>
            ) : null}
          </View>
          <View style={styles.tagRow}>
            <TicketTag label={KIND_LABEL[show.kind] ?? 'Show'} />
            <TicketTag label={state.label} testID={state.testID} />
            {show.ticketStatus ? (
              <TicketTag
                label={show.ticketStatus === 'sold_out' ? 'Sold out' : 'Cancelled'}
                testID={`ticket-status-${show.ticketStatus}`}
              />
            ) : null}
          </View>
          <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]} numberOfLines={3}>
            {title}
          </Text>
          <View style={styles.facts}>
            <Text style={[styles.dateLine, { color: c.ink }]}>{ticketDateLine(show.date, show.endDate, show.showTime)}</Text>
            {venueKnown || city ? (
              <Text style={[styles.venueLine, { color: c.ink }]} numberOfLines={2}>
                {venueKnown ? (
                  <Text
                    onPress={openVenue}
                    accessibilityRole="link"
                    accessibilityLabel={`Open ${show.venue.name}`}
                    testID="show-tabs-header-venue-link"
                    style={styles.venueLink}
                  >
                    {show.venue.name}
                  </Text>
                ) : null}
                {venueKnown && city ? ', ' : ''}
                {city ?? ''}
              </Text>
            ) : null}
            {show.tourName ? (
              <Text style={[styles.tour, { color: c.ink }]} numberOfLines={1}>
                {show.tourName}
              </Text>
            ) : null}
          </View>
        </View>
      }
      stub={
        <View style={styles.stubRow} testID="show-ticket-stub">
          {stub.value ? <Text style={[styles.stubValue, { color: c.ink }]}>{stub.value}</Text> : null}
          <Text style={[styles.stubLabel, { color: c.ink }]}>{stub.label}</Text>
        </View>
      }
    />
  );
}

export interface ShowCollapsedHeaderProps {
  show: ShowHeaderShow;
  onBack?: () => void;
  onMore?: () => void;
  topInset?: number;
}

export function ShowCollapsedHeader({
  show,
  onBack,
  onMore,
  topInset = 0,
}: ShowCollapsedHeaderProps): React.JSX.Element {
  const c = useTicketColors();
  const venue = isVenuePlaceholder(show.venue.name) ? null : show.venue.name;
  const sub = [show.date ? ticketDateLine(show.date, show.endDate, show.showTime) : null, venue]
    .filter(Boolean)
    .join(', ');
  return (
    <View
      testID="show-tabs-header"
      style={[styles.collapsed, { backgroundColor: c.fill, paddingTop: topInset + 8 }]}
    >
      {onBack ? (
        <TicketDisc label="Back" onPress={onBack}>
          <ChevronLeft size={22} color={c.ink} strokeWidth={2.2} />
        </TicketDisc>
      ) : null}
      <View style={styles.collapsedText}>
        <Text accessibilityRole="header" style={[styles.collapsedTitle, { color: c.ink }]} numberOfLines={1}>
          {showTitle(show)}
        </Text>
        {sub ? (
          <Text style={[styles.collapsedSub, { color: c.ink }]} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </View>
      {onMore ? (
        <TicketDisc label="More actions" onPress={onMore} testID="show-detail-more">
          <MoreHorizontal size={20} color={c.ink} strokeWidth={2.4} />
        </TicketDisc>
      ) : null}
    </View>
  );
}

export interface ShowStateAction {
  label: string;
  testID: string;
  onPress: () => void;
}

export interface ShowActionBarProps {
  /** I have tickets / I went, when the state allows one. */
  primary?: ShowStateAction | null;
  /** Opens the ticket link, when there is one. */
  onTickets?: (() => void) | null;
  onEdit: () => void;
  /** `bar`: pinned to the bottom with a top rule. `inline`: sits in the flow. */
  variant: 'bar' | 'inline';
  bottomInset?: number;
  maxWidth?: number;
}

export function ShowActionBar({
  primary,
  onTickets,
  onEdit,
  variant,
  bottomInset = 0,
  maxWidth,
}: ShowActionBarProps): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const row = (
    <View style={[styles.actionRow, maxWidth ? { maxWidth, width: '100%', alignSelf: 'center' } : null]}>
      {primary ? (
        <Pressable
          onPress={primary.onPress}
          accessibilityRole="button"
          accessibilityLabel={primary.label}
          testID={primary.testID}
          style={({ pressed }) => [
            styles.pill,
            styles.pillGrow,
            { backgroundColor: colors.ink, opacity: pressed ? 0.85 : 1 },
          ]}
        >
          <Check size={18} color={colors.bg} strokeWidth={2.4} />
          <Text style={[styles.pillText, { color: colors.bg }]} numberOfLines={1}>
            {primary.label}
          </Text>
        </Pressable>
      ) : null}
      {onTickets ? (
        <Pressable
          onPress={onTickets}
          accessibilityRole="button"
          accessibilityLabel="Tickets"
          testID="show-detail-open-tickets"
          style={({ pressed }) => [
            styles.pill,
            // The main button until there is a state action to put first.
            primary
              ? { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised }
              : [styles.pillGrow, { backgroundColor: colors.ink, opacity: pressed ? 0.85 : 1 }],
          ]}
        >
          <TicketIcon size={18} color={primary ? colors.ink : colors.bg} strokeWidth={2} />
          <Text style={[styles.pillText, { color: primary ? colors.ink : colors.bg }]}>Tickets</Text>
        </Pressable>
      ) : null}
      {primary || onTickets ? (
        <Pressable
          onPress={onEdit}
          accessibilityRole="button"
          accessibilityLabel="Edit show"
          testID="action-edit-show"
          style={({ pressed }) => [
            styles.iconPill,
            { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
          ]}
        >
          <Pencil size={18} color={colors.ink} strokeWidth={2} />
        </Pressable>
      ) : (
        <Pressable
          onPress={onEdit}
          accessibilityRole="button"
          accessibilityLabel="Edit show"
          testID="action-edit-show"
          style={({ pressed }) => [
            styles.pill,
            styles.pillGrow,
            { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
          ]}
        >
          <Pencil size={18} color={colors.ink} strokeWidth={2} />
          <Text style={[styles.pillText, { color: colors.ink }]}>Edit show</Text>
        </Pressable>
      )}
    </View>
  );
  if (variant === 'inline') return <View testID="show-action-bar">{row}</View>;
  return (
    <View
      testID="show-action-bar"
      style={[
        styles.bar,
        { backgroundColor: colors.bg, borderTopColor: colors.rule, paddingBottom: Math.max(bottomInset, 12) },
      ]}
    >
      {row}
    </View>
  );
}

const styles = StyleSheet.create({
  flush: {
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
  },
  chromeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  disc: {
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  discSpacer: {
    width: 44,
    height: 44,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tag: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADII.pill,
  },
  tagText: {
    fontFamily: 'Figtree 700',
    fontSize: 12,
    lineHeight: 16,
  },
  title: {
    ...TYPE_RAMP.heroTitle,
    letterSpacing: -0.8,
  },
  facts: {
    gap: 2,
  },
  dateLine: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
    lineHeight: 20,
  },
  venueLine: {
    fontFamily: 'Figtree 500',
    fontSize: 14,
    lineHeight: 20,
  },
  venueLink: {
    textDecorationLine: 'underline',
  },
  tour: {
    fontFamily: 'Figtree 400',
    fontSize: 14,
    lineHeight: 20,
    opacity: 0.78,
  },
  stubRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    paddingVertical: 4,
  },
  stubValue: {
    fontFamily: 'Figtree 800',
    fontSize: 28,
    lineHeight: 32,
    fontVariant: ['tabular-nums'],
  },
  stubLabel: {
    fontFamily: 'Figtree 700',
    fontSize: 14,
    lineHeight: 20,
  },
  collapsed: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 14,
    borderBottomLeftRadius: RADII.xl,
    borderBottomRightRadius: RADII.xl,
  },
  collapsedText: {
    flex: 1,
    minWidth: 0,
  },
  collapsedTitle: {
    fontFamily: 'Figtree 800',
    fontSize: 20,
    lineHeight: 24,
    letterSpacing: -0.3,
  },
  collapsedSub: {
    fontFamily: 'Figtree 600',
    fontSize: 12,
    lineHeight: 16,
  },
  bar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
    paddingHorizontal: 16,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pill: {
    minHeight: 48,
    paddingHorizontal: 20,
    borderRadius: RADII.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  pillGrow: {
    flexGrow: 1,
    flexShrink: 1,
  },
  pillText: {
    fontFamily: 'Figtree 700',
    fontSize: 16,
    lineHeight: 20,
  },
  iconPill: {
    width: 48,
    height: 48,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
