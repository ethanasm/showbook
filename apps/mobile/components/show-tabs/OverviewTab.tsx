/**
 * The Overview tab: what matters at this point in the show's life, and nothing
 * else. One column, two from 900pt. What else there is to do sits in the
 * page's "Show options". Same cards and words as the website's Overview.
 */

import React from 'react';
import { Image } from 'expo-image';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { countsAsSeen, ENTRY_WORDS, isVenuePlaceholder, newsRow, playsAt, presenterOf, SHOW_STATE_ACTIONS, SHOW_STATE_LABELS, type Attendance, type ShowNight } from '@showbook/shared';

import { ArrowUpRight, ChevronRight, ListMusic, Mail, MapPin, Pencil, Plus, Ticket } from '@/lib/icons';
import { useFeedback } from '@/lib/feedback';
import { useTheme, type Kind } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { dollars, initialsFor } from '@/lib/show-detail-layout';
import { ShowPassCard } from '../ShowPassCard';
import { LiveActivityRow } from '../live-activity';
import { SaleCard } from '../alerts/SaleCard';
import { UndatedCard } from '../alerts/UndatedCard';
import { DeliveryReminder, PrivateCalendarRow, ScheduleChange, useShowSchedule } from '../schedule';
import { Button, RemoteImage } from '../design-system';
import { CardLines, CardLink, CardText, EveningCard, ForecastCard, ShowCard, ShowRowLink, type ShowEvening } from '../show-page';

export interface OverviewLineupEntry {
  performerId: string;
  name: string;
  role: string;
  characterName?: string | null;
  imageUrl?: string | null;
}

export interface OverviewTabProps {
  show: ShowEvening & {
    kind: string;
    state: 'past' | 'ticketed' | 'watching';
    ticketStatus?: 'sold_out' | 'cancelled' | null;
    attendance?: Attendance | null;
    ticketUrl: string | null;
    seat: string | null;
    pricePaid: string | null;
    ticketCount: number;
  };
  night: ShowNight;
  now: number;
  /** What is in the Notes tab, saved or on its way. */
  note: string;
  /** Empty when the one artist is already the page's title. */
  lineup: OverviewLineupEntry[];
  /** Songs played, in order, once the setlist is known. */
  songs: string[];
  twoColumns: boolean;
  onOpenTab: (tab: 'notes' | 'media' | 'setlist') => void;
  onOpenPerformer: (performerId: string) => void;
  onOpenVenue: () => void;
  onOpenNews: (id: string) => void;
  /** The first photo of the night, once there is one. */
  photo?: string | null;
  onEditAttendance: () => void;
  onAddMemory: () => void;
  onEditTicket: () => void;
  onEditPlan: () => void;
  onAddVenueEmail: () => void;
  /** "Get ready for entry". */
  onPrepare: () => void;
}

const ROLE_LABEL: Record<string, string> = { headliner: 'Headliner', support: 'Support', cast: 'Cast' };

export function OverviewTab(props: OverviewTabProps): React.JSX.Element {
  const { show, night, now, note, lineup, songs, photo, twoColumns, onOpenTab, onOpenPerformer, onOpenVenue, onOpenNews, onEditAttendance, onAddMemory, onEditTicket, onEditPlan, onAddVenueEmail, onPrepare } =
    props;
  const { colors } = useTheme().tokens;
  const { showToast } = useFeedback();
  const city = isVenuePlaceholder(show.venue.city) ? null : show.venue.city;
  const schedule = useShowSchedule(show.id);
  const inCalendar = Boolean(schedule?.calendar);
  // What changed takes the main column, and the ticket goes beside it.
  const changed = Boolean(schedule?.change);
  const openNotes = () => onOpenTab('notes');
  const lineupCard = <LineupCard kind={show.kind} lineup={lineup} onOpen={onOpenPerformer} />;
  const noteCard = (
    <ShowCard
      title="Private note"
      testID="note-card"
      action={
        <CardLink
          icon={note ? Pencil : Plus}
          label={note ? 'Edit' : 'Add'}
          accessibilityLabel={note ? 'Edit private note' : 'Add private note'}
          onPress={openNotes}
        />
      }
    >
      {note ? <CardText>{note}</CardText> : null}
    </ShowCard>
  );
  const newsRows = (news: typeof show.news) =>
    news?.map((n, i) => (
      <ShowRowLink key={n.id} ruled={i > 0} icon={Mail} {...newsRow(n)} onPress={() => onOpenNews(n.id)} testID="news-row" />
    ));
  const page = (main: React.ReactNode, side: React.ReactNode) => (
    <View testID="show-tab-overview" style={[styles.page, twoColumns && styles.pair]}>
      <View style={[styles.pile, twoColumns && styles.main]}>{main}</View>
      <View style={[styles.pile, twoColumns && styles.aside]}>{side}</View>
    </View>
  );

  if (night.phase === 'past' || night.phase === 'wrap') {
    return page(
      <>
        <ShowCard
          title={night.phase === 'wrap' ? 'After the show' : (night.tag ?? SHOW_STATE_LABELS.past)}
          testID="after-card"
          action={
            night.phase === 'past' && (show.attendance || show.ticketStatus !== 'cancelled') ? (
              <CardLink label="Change" accessibilityLabel="Change attendance" onPress={onEditAttendance} testID="attendance-change" />
            ) : null
          }
        >
          {photo ? (
            <Pressable onPress={() => onOpenTab('media')} accessibilityRole="button" accessibilityLabel="Photos and videos" testID="memory-photo">
              <Image source={{ uri: photo }} style={styles.photo} contentFit="cover" transition={120} />
            </Pressable>
          ) : null}
          {note ? <CardText>{note}</CardText> : null}
          {countsAsSeen(show) ? (
            <Button
              fullWidth
              label="Add a memory"
              leftIcon={<Plus size={18} color={colors.accentText} strokeWidth={2} />}
              onPress={onAddMemory}
              testID="add-memory"
            />
          ) : null}
        </ShowCard>
        {songs.length > 0 ? (
          <ShowCard title="Actual setlist" testID="setlist-preview">
            <CardText small>
              {songs
                .slice(0, 3)
                .map((song, i) => `${i + 1}. ${song}`)
                .join(' · ')}
            </CardText>
            <CardLink icon={ListMusic} label="See all songs" onPress={() => onOpenTab('setlist')} />
          </ShowCard>
        ) : null}
        {lineupCard}
      </>,
      <>
        <ShowCard title="Your visit" testID="visit-card">
          <CardLines
            lines={[
              ['Venue', [playsAt(show), city].filter(Boolean).join(' · ')],
              ['Seat', show.seat],
              ['Tickets', show.ticketCount > 1 ? String(show.ticketCount) : null],
              ['Paid', dollars(show.pricePaid)],
            ]}
          />
        </ShowCard>
        <ShowPassCard showId={show.id} date={show.date} over={night.phase === 'past'} />
      </>,
    );
  }

  if (night.look === 'night') {
    const changes = show.news?.filter((n) => n.update.kind === 'change') ?? [];
    const asksForEmail =
      night.phase === 'today' && Boolean(show.takesVenueEmail) && !show.clock?.doors && !show.news?.some((n) => n.update.kind === 'info');
    return page(
      <>
        <ScheduleChange showId={show.id} />
        <EveningCard show={show} now={now} onEdit={onEditPlan} onOpenNews={onOpenNews} />
        <ForecastCard show={show} now={now} />
        {lineupCard}
      </>,
      <>
        <Text style={[styles.small, { color: colors.muted }]}>Saved plan only. Present your official ticket for entry.</Text>
        <View>
          {newsRows(changes)}
          {asksForEmail ? (
            <ShowRowLink ruled={changes.length > 0} icon={Mail} title={ENTRY_WORDS.email} sub={ENTRY_WORDS.emailSub} onPress={onAddVenueEmail} testID="add-venue-email" />
          ) : null}
          {night.phase === 'today' ? (
            <ShowRowLink ruled={changes.length > 0 || asksForEmail} icon={Ticket} title={ENTRY_WORDS.row} sub={ENTRY_WORDS.sub} onPress={onPrepare} testID="entry-row" />
          ) : null}
        </View>
        {noteCard}
        <LiveActivityRow showId={show.id} />
        <ShowPassCard showId={show.id} date={show.date} over={false} />
      </>,
    );
  }

  const stopped = night.look === 'archive';
  const paid = dollars(show.pricePaid);
  const watch = (
    <ShowCard title="Your watch" testID="watch-card">
      {stopped ? null : <CardText>{night.lead}</CardText>}
      {show.ticketUrl && !stopped ? (
        <Button
          fullWidth
          label="Official booking"
          leftIcon={<ArrowUpRight size={18} color={colors.accentText} strokeWidth={2} />}
          onPress={() => {
            Linking.openURL(show.ticketUrl!).catch(() => showToast({ kind: 'error', text: "Couldn't open the ticket page." }));
          }}
          testID="action-open-tickets"
        />
      ) : (
        <CardText small>{stopped ? "This show isn't going ahead as planned." : 'Check the venue for tickets.'}</CardText>
      )}
    </ShowCard>
  );
  const ticket = (
    <ShowCard
      title="Ticket details"
      testID="ticket-card"
      action={
        stopped ? null : (
          <CardLink icon={Pencil} label="Edit" accessibilityLabel="Edit ticket details" onPress={onEditTicket} testID="edit-ticket" />
        )
      }
    >
      <CardLines
        lines={[
          ['Seat', stopped ? show.seat : null],
          ['Tickets', String(show.ticketCount)],
          ['Total paid', paid && `${paid} USD`],
        ]}
      />
      {stopped ? null : <CardText small>Saved plan only. Bring your official ticket for entry.</CardText>}
      <DeliveryReminder showId={show.id} />
    </ShowCard>
  );
  return page(
    <>
      <ScheduleChange showId={show.id} />
      {show.state === 'watching' ? (
        stopped ? (
          watch
        ) : !show.date ? (
          <UndatedCard showId={show.id}>{watch}</UndatedCard>
        ) : (
          <SaleCard showId={show.id} lead={night.lead}>{watch}</SaleCard>
        )
      ) : (
        !changed && ticket
      )}
      {noteCard}
      {changed ? null : lineupCard}
    </>,
    <>
      {changed && show.state !== 'watching' ? ticket : null}
      <View>
        {newsRows(show.news)}
        <PrivateCalendarRow showId={show.id} ruled={Boolean(show.news?.length)} />
        <ShowRowLink ruled={inCalendar || Boolean(show.news?.length)} icon={MapPin} title={show.venue.name} sub={[presenterOf(show) && 'Presenter', city].filter(Boolean).join(' · ') || undefined} onPress={onOpenVenue} testID="venue-row" />
        {show.state === 'watching' && !stopped ? (
          <ShowRowLink
            ruled
            icon={Ticket}
            title={SHOW_STATE_ACTIONS.ticketed}
            sub="Add your seats and price"
            onPress={onEditTicket}
            testID="have-tickets-row"
          />
        ) : null}
      </View>
      <ShowPassCard showId={show.id} date={show.date} over={night.phase === 'cancelled'} />
      {changed ? lineupCard : null}
    </>,
  );
}

function LineupCard({
  kind,
  lineup,
  onOpen,
}: {
  kind: string;
  lineup: OverviewLineupEntry[];
  onOpen: (performerId: string) => void;
}): React.JSX.Element | null {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const tone = kind as Kind;
  if (lineup.length === 0) return null;
  return (
    <ShowCard title={kind === 'theatre' ? 'Cast' : 'Lineup'} testID="lineup-card">
      <View>
        {lineup.map((entry) => (
          <Pressable
            key={entry.performerId}
            onPress={() => onOpen(entry.performerId)}
            accessibilityRole="button"
            accessibilityLabel={entry.name}
            style={({ pressed }) => [styles.artist, pressed && { backgroundColor: colors.surfaceHover }]}
          >
            {entry.imageUrl ? (
              <RemoteImage uri={entry.imageUrl} name={entry.name} kind={tone} size="custom" width={40} height={40} style={styles.avatar} />
            ) : (
              <View style={[styles.avatar, { backgroundColor: tokens.kindTint(tone) }]}>
                <Text style={[styles.initials, { color: tokens.kindInk(tone) }]}>{initialsFor(entry.name)}</Text>
              </View>
            )}
            <View style={styles.artistText}>
              <Text style={[styles.artistName, { color: colors.ink }]}>{entry.name}</Text>
              <Text style={[styles.small, { color: colors.muted }]}>
                {entry.characterName ? `as ${entry.characterName}` : (ROLE_LABEL[entry.role] ?? entry.role)}
              </Text>
            </View>
            <ChevronRight size={18} color={colors.muted} strokeWidth={2} />
          </Pressable>
        ))}
      </View>
    </ShowCard>
  );
}

const styles = StyleSheet.create({
  page: { gap: 16, paddingHorizontal: 16, paddingTop: 6 },
  pair: { flexDirection: 'row', alignItems: 'flex-start', gap: 26 },
  pile: { gap: 16, minWidth: 0 },
  main: { flex: 1.48, gap: 20 },
  aside: { flex: 1, gap: 20 },
  photo: { width: '100%', aspectRatio: 1.75, borderRadius: RADII.md },
  small: { fontFamily: 'Figtree 400', fontSize: 14, lineHeight: 20 },
  artist: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 6 },
  avatar: { width: 40, height: 40, borderRadius: RADII.pill, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  initials: { fontFamily: 'Figtree 700', fontSize: 14 },
  artistText: { flex: 1, minWidth: 0 },
  artistName: { fontFamily: 'Figtree 700', fontSize: 16, lineHeight: 21 },
});
