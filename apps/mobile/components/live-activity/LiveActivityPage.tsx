/**
 * What the lock screen and the Dynamic Island say about tonight's show, and
 * whether they may say it while the phone is locked. iPhone only: the website
 * and iPad have the show's Overview.
 */

import React from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { formatWait, type LivePlan } from '@showbook/shared';
import { reportClientEvent } from '@/lib/telemetry';
import { ArrowUpRight, Lock, Ticket } from '@/lib/icons';
import { liveSession, useLiveActivity } from '@/lib/live-activity';
import { useMinuteClock } from '@/lib/useMinuteClock';
import { BrandMark } from '../BrandMark';
import { Card, CardButton, CardText, CardTitle, SmallPage, TextAction } from '../schedule/parts';

const KEPT = 'Your plan stays in Showbook. Open Overview for the latest saved details.';

export function LiveActivityPage({ showId }: { showId: string }): React.JSX.Element {
  const router = useRouter();
  const { state, plan, hidden } = useLiveActivity();
  const now = useMinuteClock();
  const mine = plan?.showId === showId ? plan.plan : null;
  const overview = () => (router.canGoBack() ? router.back() : router.replace(`/show/${showId}`));
  const attempt = (run: Promise<unknown> | undefined) =>
    void run?.catch((err: unknown) =>
      reportClientEvent({ event: 'live_activity.failed', level: 'warn', message: err instanceof Error ? err.name : 'unknown' }),
    );

  if (!mine || state !== 'on') {
    const off = mine !== null && state === 'off';
    const closed = mine !== null && state === 'closed';
    return (
      <SmallPage title="Live Activity" back={`/show/${showId}`}>
        <Card testID="live-activity-off">
          <CardTitle>{off ? 'Live Activities are off' : closed ? 'Live Activity closed' : 'No active show'}</CardTitle>
          <CardText>{KEPT}</CardText>
          <CardButton label="Open Overview" onPress={overview} />
          {off ? <TextAction label="Turn them on in iPhone Settings" onPress={() => void Linking.openSettings()} /> : null}
          {closed ? <TextAction label="Show it again" onPress={() => attempt(liveSession?.again())} /> : null}
        </Card>
      </SmallPage>
    );
  }

  return (
    <SmallPage title="Live Activity" back={`/show/${showId}`}>
      <LinearGradient colors={['#3A2416', '#16131C', '#0E0E13']} style={styles.phone} testID="live-activity-preview">
        <Island plan={mine} now={now} />
        <View style={styles.clock} accessible={false} importantForAccessibility="no-hide-descendants" aria-hidden>
          <Lock size={22} color={WHITE} strokeWidth={2} />
          <Text style={styles.date}>{new Date(now).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</Text>
          <Text style={styles.time} maxFontSizeMultiplier={1}>
            {new Date(now).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/, '')}
          </Text>
        </View>
        <LockCard plan={mine} now={now} />
      </LinearGradient>
      <TextAction
        icon={Lock}
        label={hidden ? 'Show details' : 'Hide while locked'}
        onPress={() => attempt(liveSession?.setHidden(!hidden))}
      />
      <CardText small>
        {hidden
          ? 'The lock screen says only that there is a show. Open Showbook for the rest.'
          : 'Anyone who can see your lock screen can read this.'}
      </CardText>
    </SmallPage>
  );
}

const countdown = (plan: LivePlan, now: number) => (plan.countTo !== null && plan.countTo > now ? formatWait(plan.countTo - now) : null);

function Island({ plan, now }: { plan: LivePlan; now: number }): React.JSX.Element {
  const wait = countdown(plan, now);
  return (
    <View style={styles.island} accessible accessibilityLabel={`Dynamic Island: ${plan.hidden ? 'Showbook' : (wait ?? (plan.pill || plan.later))}`}>
      <BrandMark size={22} fill={GOLD} />
      <Text style={styles.islandText}>{plan.hidden ? 'Showbook' : (wait ?? (plan.pill || plan.later))}</Text>
    </View>
  );
}

function LockCard({ plan, now }: { plan: LivePlan; now: number }): React.JSX.Element {
  const wait = countdown(plan, now);
  const Icon = plan.hidden ? Lock : plan.button === 'Open tickets' ? ArrowUpRight : Ticket;
  return (
    <View style={styles.card} testID="live-activity-card">
      <View style={styles.between}>
        <Text style={styles.cap}>SHOWBOOK</Text>
        <View style={styles.pill}>
          <Text style={styles.pillText}>{wait ? `${wait} ${plan.countWords}` : plan.pill || plan.later}</Text>
        </View>
      </View>
      <View>
        <Text style={styles.title}>{plan.title}</Text>
        <Text style={styles.soft}>{plan.place}</Text>
      </View>
      {plan.hidden ? null : (
        <View style={styles.between}>
          {plan.seat ? <Text style={styles.seat}>{plan.seat}</Text> : null}
          <Text style={styles.small}>{plan.foot}</Text>
        </View>
      )}
      <View style={[styles.between, styles.bottom]}>
        {plan.times.map(({ label, value }) => (
          <View key={label} accessible>
            <Text style={styles.small}>{label}</Text>
            <Text style={styles.value}>{value}</Text>
          </View>
        ))}
        <View style={styles.button}>
          <Text style={styles.buttonText}>{plan.button}</Text>
          <Icon size={16} color={INK} strokeWidth={2} />
        </View>
      </View>
    </View>
  );
}

/** The lock screen's own colours, in the light theme too. */
const WHITE = '#FFFFFF';
const SOFT = '#C9C9D1';
const GOLD = '#FFD166';
const INK = '#161618';

const styles = StyleSheet.create({
  phone: { borderRadius: 28, padding: 16, gap: 22, overflow: 'hidden' },
  island: {
    flexDirection: 'row',
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 40,
    minWidth: 180,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 24,
    backgroundColor: '#000000',
  },
  islandText: { color: WHITE, fontFamily: 'Figtree 700', fontSize: 14, lineHeight: 19, fontVariant: ['tabular-nums'] },
  clock: { alignItems: 'center', gap: 4 },
  date: { color: WHITE, fontFamily: 'Figtree 600', fontSize: 16, lineHeight: 21 },
  time: { color: WHITE, fontFamily: 'Figtree 700', fontSize: 76, lineHeight: 84, letterSpacing: -3 },
  card: { gap: 10, padding: 16, borderWidth: 1, borderColor: '#34343F', borderRadius: 24, backgroundColor: '#17181F' },
  between: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, rowGap: 6 },
  bottom: { marginTop: 2 },
  cap: { color: SOFT, fontFamily: 'Figtree 700', fontSize: 12, lineHeight: 16, letterSpacing: 1.2 },
  pill: { paddingVertical: 4, paddingHorizontal: 10, borderRadius: 16, backgroundColor: GOLD },
  pillText: { color: INK, fontFamily: 'Figtree 700', fontSize: 13, lineHeight: 18 },
  title: { color: WHITE, fontFamily: 'Figtree 800', fontSize: 21, lineHeight: 26, letterSpacing: -0.6 },
  soft: { color: SOFT, fontFamily: 'Figtree 500', fontSize: 15, lineHeight: 20 },
  seat: { color: WHITE, fontFamily: 'Figtree 700', fontSize: 16, lineHeight: 21 },
  small: { color: SOFT, fontFamily: 'Figtree 400', fontSize: 13, lineHeight: 18 },
  value: { color: WHITE, fontFamily: 'Figtree 700', fontSize: 15, lineHeight: 20 },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    flexGrow: 1,
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: GOLD,
  },

  buttonText: { color: INK, fontFamily: 'Figtree 700', fontSize: 14, lineHeight: 19 },
});
