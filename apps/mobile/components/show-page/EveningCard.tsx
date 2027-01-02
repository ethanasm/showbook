/** Show day: how to get there, which door and when, and who says so. */

import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { directionsUrl, eveningSource, isVenuePlaceholder, placeOf, venueTime, type ShowClock, type StagePlace } from '@showbook/shared';

import { ChevronDown, ChevronRight, Navigation, Pencil, Plus } from '@/lib/icons';
import { useFeedback } from '@/lib/feedback';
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
  venue: {
    id: string;
    name: string;
    city: string | null;
    stateRegion?: string | null;
    latitude?: number | string | null;
    longitude?: number | string | null;
    googlePlaceId?: string | null;
  };
}

export function EveningCard({ show, now, onEdit }: { show: ShowEvening; now: number; onEdit: () => void }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const { showToast } = useFeedback();
  const [open, setOpen] = React.useState(false);
  const { venue, clock = null, plan = null, listing = null } = show;
  const room = listing?.room ?? show.place?.name;
  const source = eveningSource({ date: show.date, clock, plan, listing }, now);
  const sparse = !clock?.doors && !plan?.entrance && !plan?.entryNotes;
  const place = [isVenuePlaceholder(venue.city) ? null : venue.city, venue.stateRegion].filter(Boolean).join(', ');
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
      <CardText>{[venue.name, place].filter(Boolean).join(' · ')}</CardText>
      <CardLines
        lines={[
          ['Room', room === venue.name ? null : room],
          ['Doors', venueTime(clock?.doors, clock?.zone)],
          ['Entrance', plan?.entrance],
          ['Ends', venueTime(clock?.ends, clock?.zone)],
        ]}
      />
      {plan?.entryNotes ? <CardText small>{plan.entryNotes}</CardText> : null}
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
            {source.sources.map(({ label, text }) => (
              <CardText key={label} small>
                {`${label}: ${text}`}
              </CardText>
            ))}
            <CardText small>Times can change. Your ticket and the venue have the last word.</CardText>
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
