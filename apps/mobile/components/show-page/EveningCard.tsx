/** Show day: how to get there, which door and when, and who says so. */

import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { directionsUrl, eveningSource, placeOf, rulesLine, venueInfoSources, venueLine, venueTime, type KeptNews, type ShowClock, type StagePlace, type VenueInfo } from '@showbook/shared';

import { ChevronDown, ChevronRight, Mail, Navigation, Pencil, Plus } from '@/lib/icons';
import { useFeedback } from '@/lib/feedback';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { Button } from '../design-system';
import { CardLines, CardLink, CardText, ShowCard } from './cards';

/** What the show page knows about the evening. A copy saved by an older version has less. */
export interface ShowEvening {
  id: string;
  date: string | null;
  clock?: ShowClock | null;
  plan?: {
    doors: string | null;
    ends: string | null;
    entrance: string | null;
    entryNotes: string | null;
    updatedAt: string;
  } | null;
  listing?: { source: string; checkedAt: string; room?: string | null } | null;
  /** The stage, when it has an address of its own. */
  place?: StagePlace | null;
  venueInfo?: VenueInfo;
  news?: KeptNews[];
  /** Venue emails can be forwarded here. */
  takesVenueEmail?: boolean;
  venue: {
    id: string;
    name: string;
    city: string | null;
    stateRegion?: string | null;
    latitude?: number | string | null;
    longitude?: number | string | null;
    googlePlaceId?: string | null;
    outdoorSource?: string | null;
  };
}

const NO_INFO: VenueInfo = { address: null, curfew: null, rules: null };

export function EveningCard({
  show,
  now,
  onEdit,
  onOpenNews,
}: {
  show: ShowEvening;
  now: number;
  onEdit: () => void;
  onOpenNews: (id: string) => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const { showToast } = useFeedback();
  const [open, setOpen] = React.useState(false);
  const { venue, clock = null, plan = null, listing = null, venueInfo = NO_INFO } = show;
  const evening = { date: show.date, clock };
  const email = show.news?.find((n) => n.update.kind === 'info');
  const source = eveningSource({ ...evening, plan, listing, email }, now);
  const room = listing?.room ?? show.place?.name;
  const sparse = !clock?.doors && !plan?.entrance && !plan?.entryNotes;
  const { online } = useNetwork();
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <ShowCard
      title="Venue & evening"
      testID="evening-card"
      action={
        <CardLink
          icon={Navigation}
          label="Directions"
          testID="directions"
          onPress={() => {
            Linking.openURL(directionsUrl(placeOf(venue, show.place))).catch(() => showToast({ kind: 'error', text: "Couldn't open maps." }));
          }}
        />
      }
    >
      <CardText>{venueLine(venue, show.place?.address ?? venueInfo.address)}</CardText>
      <CardLines
        lines={[
          ['Room', room === venue.name ? null : room],
          ['Doors', venueTime(clock?.doors, clock?.zone)],
          ['Entrance', plan?.entrance],
          ['Curfew', venueTime(venueInfo.curfew, clock?.zone)],
          ['Ends', venueTime(clock?.ends, clock?.zone)],
        ]}
      />
      {plan?.entryNotes ? <CardText small>{plan.entryNotes}</CardText> : null}
      {venueInfo.rules ? <CardText small>{rulesLine(venueInfo.rules, evening, now)}</CardText> : null}
      <View>
        <Pressable
          onPress={() => setOpen((was) => !was)}
          accessibilityRole="button"
          aria-expanded={open}
          accessibilityLabel={`${source.title}, ${source.sub}. Source`}
          testID="evening-source"
          style={styles.source}
        >
          <View style={styles.sourceText}>
            <Text style={[styles.sourceTitle, { color: colors.ink }]}>{source.title}</Text>
            <Text style={[styles.small, { color: colors.muted }]}>{source.sub}</Text>
          </View>
          <Text style={[styles.small, { color: colors.ink }]}>Source</Text>
          <Chevron size={18} color={colors.ink} strokeWidth={2} />
        </Pressable>
        {open ? (
          <View style={styles.more}>
            {[...source.sources, ...venueInfoSources(venueInfo, evening, now)].map(({ label, text }) => (
              <CardText key={label} small>
                {`${label}: ${text}`}
              </CardText>
            ))}
            <CardText small>Times can change. Your ticket and the venue have the last word.</CardText>
            {email && online ? <CardLink icon={Mail} label="Read the venue's email" onPress={() => onOpenNews(email.id)} testID="venue-email" /> : null}
            {sparse ? null : <CardLink icon={Pencil} label="Edit times and entry" onPress={onEdit} testID="edit-plan" />}
          </View>
        ) : null}
      </View>
      {sparse ? (
        <Button
          fullWidth
          variant="secondary"
          label="Add doors or entry notes"
          leftIcon={<Plus size={18} color={colors.ink} strokeWidth={2} />}
          onPress={onEdit}
          testID="add-plan"
        />
      ) : null}
    </ShowCard>
  );
}

const styles = StyleSheet.create({
  source: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingVertical: 6 },
  sourceText: { flex: 1, minWidth: 0 },
  sourceTitle: { fontFamily: 'Figtree 700', fontSize: 16, lineHeight: 21 },
  small: { fontFamily: 'Figtree 400', fontSize: 14, lineHeight: 20 },
  more: { gap: 6, paddingTop: 6 },
});
