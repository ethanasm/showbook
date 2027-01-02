/**
 * The ticket a show is drawn as: yellow until its day, a wide photo over a
 * solid plate on the day, neutral once it is over (`showNight`). Without a
 * photo, or when it won't load, it stays the yellow one with a stripe in the
 * colour of its kind. Mirrors `apps/web/components/show-page/ShowHero.tsx`.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Image, type ImageSource } from 'expo-image';
import {
  isVenuePlaceholder,
  seatLabel,
  SHOW_STATE_LABELS,
  ticketDate,
  venueTime,
  type Attendance,
  type ShowClock,
  type ShowNight,
  playsAt,
  presenterOf,
  type StagePlace,
} from '@showbook/shared';

import { ArrowUpRight, ChevronRight, Eye, TicketCheck } from '@/lib/icons';
import { useTheme, type Kind } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';

/** From here up the stub sits beside the ticket instead of under it. */
const SIDE_STUB_MIN = 520;
/** Quieter text on the yellow, 9:1 against it. */
const GOLD_INK = '#3D3010';
const ON_DARK = '#FFFFFF';

const KIND_LABEL: Record<string, string> = {
  concert: 'Concert',
  theatre: 'Theatre',
  comedy: 'Comedy',
  festival: 'Festival',
  film: 'Film',
};

export interface HeroShow {
  kind: string;
  state: 'past' | 'ticketed' | 'watching';
  ticketStatus?: 'sold_out' | 'cancelled' | null;
  attendance?: Attendance | null;
  date: string | null;
  endDate: string | null;
  clock?: ShowClock | null;
  seat: string | null;
  tourName?: string | null;
  venue: { id: string; name: string; city: string | null };
  /** The stage it is on, when that isn't the venue's own. */
  place?: StagePlace | null;
}

export interface HeroAction {
  label: string;
  onPress: () => void;
  /** Leaves the app. */
  external?: boolean;
  /** Opens another screen: an arrow onwards. */
  onward?: boolean;
  testID?: string;
}

export interface ShowHeroProps {
  show: HeroShow;
  night: ShowNight;
  title: string;
  /** Opens the artist, for a show that is one artist's. */
  onTitle?: () => void;
  /** What VoiceOver says the title does. */
  titleHint?: string;
  /** For a ticket that has its actions on a long press. */
  onLongPress?: () => void;
  onVenue?: () => void;
  /** The days a show without a date yet runs, in place of its date. */
  run?: string | null;
  photo: ImageSource | null;
  offline?: boolean;
  /** The one main button, on the stub. */
  action?: HeroAction | null;
  /** A show that is only watched has nothing for a stub. Home gives it one, for its button. */
  watchStub?: boolean;
}

export function ShowHero({ show, night, title, onTitle, titleHint = 'Opens the artist', onLongPress, onVenue, run, photo, offline = false, action, watchStub = false }: ShowHeroProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const window = useWindowDimensions();
  const [measured, setMeasured] = React.useState<number | null>(null);
  const [broken, setBroken] = React.useState<string | null>(null);

  const wide = (measured ?? window.width - 32) >= SIDE_STUB_MIN;
  const art = photo?.uri && photo.uri !== broken ? photo : null;
  const staged = night.look === 'night' && art !== null;
  const archive = night.look === 'archive';
  const ahead = night.phase === 'ahead';
  const held = show.state === 'ticketed';
  const presenter = presenterOf(show);
  const city = isVenuePlaceholder(show.venue.city) ? null : show.venue.city;
  const seat = show.seat && seatLabel(show.seat);
  const doors = venueTime(show.clock?.doors, show.clock?.zone);
  const tag =
    night.tag ??
    (show.ticketStatus === 'sold_out' && !held ? 'Sold out' : SHOW_STATE_LABELS[night.phase === 'past' ? 'past' : show.state]);
  // Without a connection the seat is worth more than a button that can't open.
  const saved = offline && night.look === 'night';
  const stub = held
    ? ahead || night.look === 'night' || night.phase === 'wrap'
    : watchStub && show.state === 'watching';
  const seatFirst = Boolean(seat) && (saved || ahead);
  const big = seatFirst ? seat : night.lead;
  const small = ahead ? (seat ? night.lead : 'Ticketed') : seatFirst ? 'Saved seat' : night.hint;
  const seatLine = [saved ? null : seat, doors && `Doors ${doors}`].filter(Boolean).join(' · ');

  const plate = staged ? colors.surface : archive ? colors.surfaceRaised : colors.accent;
  const ink = staged || archive ? colors.ink : colors.accentText;
  const soft = staged || archive ? colors.muted : GOLD_INK;
  const stubInk = archive ? colors.ink : colors.accentText;
  const Status = show.state === 'watching' ? Eye : TicketCheck;
  const tagInk = staged ? colors.accentStrong : ink;
  const thumb = wide ? THUMB_WIDE : THUMB;

  const picture = (
    <Image
      source={art}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      contentPosition={{ left: '50%', top: '25%' }}
      cachePolicy="disk"
      onError={() => setBroken(art?.uri ?? null)}
      accessible={false}
    />
  );

  return (
    <View
      testID="show-hero"
      onLayout={(e) => setMeasured(Math.round(e.nativeEvent.layout.width))}
      style={[
        styles.hero,
        { backgroundColor: plate },
        staged && { borderWidth: 1, borderColor: colors.rule },
        !art && { borderTopWidth: 5, borderTopColor: tokens.kindColor(show.kind as Kind) },
      ]}
    >
      {staged ? (
        <View
          testID="show-hero-stage"
          style={{ height: (wide ? 126 : 104) - (window.height <= 700 ? 22 : 0), backgroundColor: colors.surfaceRaised }}
        >
          {picture}
        </View>
      ) : null}
      <View style={wide && styles.side}>
        <View style={[styles.body, wide && styles.bodyWide]}>
          <View style={styles.between}>
            <Text style={[styles.kind, { color: ink }]}>{(KIND_LABEL[show.kind] ?? 'Show').toUpperCase()}</Text>
            <View style={styles.tag}>
              <Status size={16} color={tagInk} strokeWidth={2} />
              <Text testID="show-status" style={[styles.tagText, { color: tagInk }]}>
                {tag}
              </Text>
            </View>
          </View>
          <View style={styles.between}>
            <View style={styles.names}>
              {/* Still read as the page's heading; the room around it is only for fingers. */}
              <Pressable onPress={onTitle} onLongPress={onLongPress} disabled={!onTitle} accessible={false} hitSlop={{ top: 12, bottom: 2 }}>
                <Text
                  accessibilityRole="header"
                  accessibilityHint={onTitle ? titleHint : undefined}
                  onPress={onTitle}
                  onLongPress={onLongPress}
                  style={[styles.title, wide && styles.titleWide, { color: ink }]}
                >
                  {title}
                </Text>
              </Pressable>
              <Pressable
                onPress={onVenue}
                onLongPress={onLongPress}
                accessibilityRole="link"
                accessibilityLabel={presenter ? `${playsAt(show)}${city ? `, ${city}` : ''}. Presented by ${presenter}` : `${show.venue.name}${city ? `, ${city}` : ''}`}
                hitSlop={{ top: 6, bottom: 16 }}
                testID="show-hero-venue"
              >
                <Text style={[styles.place, { color: ink }]}>{[playsAt(show), city].filter(Boolean).join(' · ')}</Text>
                {presenter ? <Text testID="show-presenter" style={[styles.tour, { color: soft }]}>{`Presented by ${presenter}`}</Text> : null}
              </Pressable>
              {show.tourName && !staged ? <Text style={[styles.tour, { color: soft }]}>{show.tourName}</Text> : null}
            </View>
            {art && !staged ? <View style={[styles.thumb, thumb]}>{picture}</View> : null}
          </View>
          <Text style={[styles.when, { color: soft }]}>
            {(!show.date && run) || ticketDate({ ...show, clock: show.clock ?? null }, { withYear: !ahead && show.state !== 'watching' })}
          </Text>
          {night.look === 'night' && seatLine ? <Text style={[styles.seat, { color: ink }]}>{seatLine}</Text> : null}
        </View>
        {stub ? (
          <View
            testID="show-stub"
            style={[styles.stub, wide && styles.stubWide, { backgroundColor: archive ? 'transparent' : colors.accent }]}
          >
            {/* A one-sided dashed border doesn't draw on iOS, so clip a whole box. */}
            <View style={wide ? styles.cutWide : styles.cut} pointerEvents="none">
              <View style={[wide ? styles.dashWide : styles.dash, { borderColor: archive ? colors.ruleStrong : 'rgba(70,49,1,0.4)' }]} />
            </View>
            <View style={[styles.notch, wide ? styles.notchTop : styles.notchLeft, { backgroundColor: colors.bg }]} />
            <View style={[styles.notch, wide ? styles.notchBottom : styles.notchRight, { backgroundColor: colors.bg }]} />
            <View style={wide ? styles.stubTextWide : styles.stubText}>
              <Text
                style={[
                  styles.lead,
                  wide && styles.centred,
                  { color: stubInk },
                  staged ? (wide ? LEAD_NIGHT_WIDE : LEAD_NIGHT) : wide ? LEAD_WIDE : null,
                ]}
              >
                {big}
              </Text>
              {small ? (
                <Text
                  testID="show-countdown"
                  style={[styles.hint, wide && styles.centred, { color: archive ? colors.muted : GOLD_INK }]}
                >
                  {small}
                </Text>
              ) : null}
            </View>
            {saved ? (
              <Text style={[styles.bring, wide && styles.centred, { color: stubInk }]}>Bring your official ticket for entry.</Text>
            ) : action ? (
              <Pressable
                onPress={action.onPress}
                accessibilityRole="button"
                accessibilityLabel={action.label}
                testID={action.testID}
                style={({ pressed }) => [
                  styles.button,
                  { backgroundColor: archive ? colors.ink : colors.accentText, opacity: pressed ? 0.85 : 1 },
                ]}
              >
                <Text style={[styles.buttonText, { color: archive ? colors.bg : ON_DARK }]}>{action.label}</Text>
                {action.external ? <ArrowUpRight size={18} color={archive ? colors.bg : ON_DARK} strokeWidth={2} /> : null}
                {action.onward ? <ChevronRight size={18} color={archive ? colors.bg : ON_DARK} strokeWidth={2} /> : null}
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const THUMB = { width: 76, height: 76 };
const THUMB_WIDE = { width: 148, height: 92 };
const LEAD_WIDE = { fontSize: 24, lineHeight: 28 };
const LEAD_NIGHT = { fontSize: 25, lineHeight: 29 };
const LEAD_NIGHT_WIDE = { fontSize: 34, lineHeight: 39 };

const styles = StyleSheet.create({
  hero: { borderRadius: 20, overflow: 'hidden' },
  side: { flexDirection: 'row' },
  body: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 14, gap: 8 },
  bodyWide: { flex: 1, minWidth: 0, paddingHorizontal: 28, paddingVertical: 22, gap: 10, justifyContent: 'center' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  kind: { fontFamily: 'Figtree 700', fontSize: 12, lineHeight: 16, letterSpacing: 1.2 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  tagText: { fontFamily: 'Figtree 700', fontSize: 14, lineHeight: 18, flexShrink: 1 },
  names: { flex: 1, minWidth: 0 },
  title: { fontFamily: 'Figtree 800', fontSize: 27, lineHeight: 30, letterSpacing: -1.1, marginBottom: 4 },
  titleWide: { fontSize: 36, lineHeight: 39, letterSpacing: -1.4 },
  place: { fontFamily: 'Figtree 600', fontSize: 16, lineHeight: 22 },
  tour: { fontFamily: 'Figtree 500', fontSize: 14, lineHeight: 20 },
  when: { fontFamily: 'Figtree 500', fontSize: 16, lineHeight: 22 },
  seat: { fontFamily: 'Figtree 700', fontSize: 16, lineHeight: 22 },
  thumb: {
    flexShrink: 0,
    marginRight: 3,
    overflow: 'hidden',
    borderRadius: 13,
    borderWidth: 2,
    borderColor: 'rgba(22,22,24,0.08)',
    transform: [{ rotate: '3deg' }],
  },
  // Large text has no room for the two side by side, so the button wraps under.
  stub: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 18, paddingVertical: 13 },
  stubWide: { flexDirection: 'column', alignItems: 'stretch', justifyContent: 'center', gap: 16, flexWrap: 'nowrap', width: 220, padding: 20 },
  stubText: { flexGrow: 1, flexShrink: 1, flexBasis: 90 },
  stubTextWide: { minWidth: 0 },
  centred: { textAlign: 'center', maxWidth: undefined },
  lead: { fontFamily: 'Figtree 800', fontSize: 18, lineHeight: 21, letterSpacing: -0.45 },
  hint: { fontFamily: 'Figtree 500', fontSize: 14, lineHeight: 19, marginTop: 2 },
  bring: { fontFamily: 'Figtree 500', fontSize: 14, lineHeight: 19, flexShrink: 1, maxWidth: 140 },
  button: {
    minHeight: 48,
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
    borderRadius: RADII.md,
  },
  buttonText: { fontFamily: 'Figtree 700', fontSize: 15, lineHeight: 20 },
  cut: { position: 'absolute', top: 0, left: 0, right: 0, height: 2, overflow: 'hidden' },
  dash: { height: 8, borderWidth: 2, borderStyle: 'dashed' },
  cutWide: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 2, overflow: 'hidden' },
  dashWide: { width: 8, height: '100%', borderWidth: 2, borderStyle: 'dashed' },
  notch: { position: 'absolute', width: 18, height: 18, borderRadius: 9 },
  notchLeft: { top: -9, left: -9 },
  notchRight: { top: -9, right: -9 },
  notchTop: { top: -9, left: -9 },
  notchBottom: { bottom: -9, left: -9 },
});
