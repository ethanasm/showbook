/**
 * NextUpTicket — Home's next show as the Datebook `Ticket` (replaces the
 * full-bleed HeroShowCard).
 *
 * Body: "Next up" (or "Today" / "Tonight") with kind and state tags, the headliner at
 * the hero size, the date, the venue, and the show's
 * picture (headliner photo, venue photo or the kind monogram). Stub, under
 * the perforation: the live countdown and the More button.
 *
 * Tapping the body opens the show; long-press and More open the same
 * action sheet. Everything on the ticket is `accentText` on `accent`, the
 * same in both themes.
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { pastShowLabel, SHOW_STATE_LABELS, type Attendance, isShowUnderWay, showDayWord } from '@showbook/shared';
import { useLiveCountdown } from '@showbook/shared/hooks';
import { useTheme, type Kind, type ShowState } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { hapticImpactMedium } from '@/lib/haptics';
import { longDateLabel, stubCountdown } from '@/lib/home-format';
import { MoreButton, RemoteImage, Ticket } from '../design-system';

export interface NextUpTicketShow {
  id: string;
  kind: Kind;
  state: ShowState;
  attendance?: Attendance | null;
  ticketStatus?: string | null;
  headliner: string;
  venue: string;
  city: string | null;
  /** YYYY-MM-DD. */
  date: string | null;
  /** A festival's last day. */
  endDate?: string | null;
}

export interface NextUpTicketProps {
  show: NextUpTicketShow;
  isTonight: boolean;
  imageUrl?: string | null;
  imageHeaders?: Record<string, string>;
  onPress: () => void;
  onLongPress: () => void;
}

const KIND_LABEL: Record<string, string> = {
  concert: 'Concert',
  comedy: 'Comedy',
  theatre: 'Theatre',
  festival: 'Festival',
  sports: 'Sports',
  film: 'Film',
};

const ROW_A11Y_ACTIONS = [{ name: 'longpress', label: 'More actions' }];
const PHOTO = 84;

export function NextUpTicket({
  show,
  isTonight,
  imageUrl,
  imageHeaders,
  onPress,
  onLongPress,
}: NextUpTicketProps): React.JSX.Element {
  const { tokens } = useTheme();
  const ink = tokens.colors.accentText;
  const live = useLiveCountdown(show.date, { fallback: '' });
  const underWay = isShowUnderWay(show.date, show.endDate);
  const countdown = stubCountdown(underWay ? 'on now' : live);
  // Re-read each minute with the countdown, so it turns into "Tonight" at 5 PM.
  const lead = underWay ? 'On now' : isTonight ? showDayWord() : 'Next up';
  const dateLabel = longDateLabel(show.date);
  const where = show.city ? `${show.venue}, ${show.city}` : show.venue;

  const fireLongPress = () => {
    void hapticImpactMedium();
    onLongPress();
  };

  const body = (
    <Pressable
      testID="home-next-up-open"
      onPress={onPress}
      onLongPress={fireLongPress}
      delayLongPress={300}
      accessibilityRole="button"
      accessibilityLabel={`${lead}: ${show.headliner} at ${show.venue}`}
      accessibilityActions={ROW_A11Y_ACTIONS}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'longpress') onLongPress();
      }}
      style={({ pressed }) => [styles.bodyPress, pressed && styles.pressed]}
    >
      <View style={styles.tags}>
        <View style={[styles.tag, { backgroundColor: ink }]}>
          <Text style={[styles.tagText, { color: tokens.colors.accent }]}>
            {lead}
          </Text>
        </View>
        <SoftTag ink={ink} label={KIND_LABEL[show.kind] ?? show.kind} />
        <SoftTag ink={ink} label={show.state === 'past' ? pastShowLabel(show) : SHOW_STATE_LABELS[show.state]} />
      </View>
      <View style={styles.main}>
        <View style={styles.text}>
          <Text style={[styles.headliner, { color: ink }]} numberOfLines={2}>
            {show.headliner}
          </Text>
          <Text style={[styles.line, styles.dateLine, { color: ink }]} numberOfLines={1}>
            {dateLabel ? <Text style={styles.strong}>{dateLabel}</Text> : 'Date to be announced'}
          </Text>
          <Text style={[styles.line, { color: ink }]} numberOfLines={1}>
            {where}
          </Text>
        </View>
        <RemoteImage
          uri={imageUrl ?? null}
          headers={imageHeaders}
          name={show.headliner}
          kind={show.kind}
          size="custom"
          width={PHOTO}
          height={PHOTO}
          style={styles.photo}
          accessibilityLabel={`${show.headliner} photo`}
        />
      </View>
    </Pressable>
  );

  const stub = (
    <>
      <Text style={[styles.countdown, { color: ink }]} numberOfLines={1}>
        <Text style={styles.figure}>{countdown.figure} </Text>
        {countdown.caption}
      </Text>
      <MoreButton label={show.headliner} onPress={onLongPress} tone="onAccent" />
    </>
  );

  return <Ticket testID="home-next-up" body={body} stub={stub} />;
}

function SoftTag({ ink, label }: { ink: string; label: string }): React.JSX.Element {
  return (
    <View style={styles.tag}>
      <View pointerEvents="none" style={[styles.tagWash, { backgroundColor: ink }]} />
      <Text style={[styles.tagText, { color: ink }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // Ticket pads its body (18 / 20 / 16); the pressable takes that padding
  // over so the whole body is the tap target.
  bodyPress: {
    marginTop: -18,
    marginBottom: -16,
    marginHorizontal: -20,
    paddingTop: 18,
    paddingBottom: 16,
    paddingHorizontal: 20,
    gap: 12,
  },
  pressed: {
    opacity: 0.85,
  },
  tags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tag: {
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: RADII.pill,
    overflow: 'hidden',
  },
  tagWash: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: 0.1,
  },
  tagText: {
    fontFamily: 'Figtree 700',
    fontSize: 12,
    lineHeight: 16,
  },
  main: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  text: {
    flex: 1,
    minWidth: 0,
  },
  headliner: {
    fontFamily: TYPE_RAMP.heroTitle.fontFamily,
    fontSize: TYPE_RAMP.heroTitle.fontSize,
    lineHeight: TYPE_RAMP.heroTitle.lineHeight,
    letterSpacing: TYPE_RAMP.heroTitle.fontSize * -0.04,
  },
  line: {
    fontFamily: 'Figtree 400',
    fontSize: 14,
    lineHeight: 19,
    marginTop: 2,
  },
  dateLine: {
    marginTop: 8,
  },
  strong: {
    fontFamily: 'Figtree 700',
  },
  photo: {
    width: PHOTO,
    height: PHOTO,
    borderRadius: RADII.lg,
    flexShrink: 0,
  },
  countdown: {
    flex: 1,
    fontFamily: 'Figtree 700',
    fontSize: 14,
    lineHeight: 32,
    fontVariant: ['tabular-nums'],
  },
  figure: {
    fontFamily: TYPE_RAMP.screenTitle.fontFamily,
    fontSize: TYPE_RAMP.screenTitle.fontSize,
    letterSpacing: TYPE_RAMP.screenTitle.fontSize * -0.03,
  },
});
