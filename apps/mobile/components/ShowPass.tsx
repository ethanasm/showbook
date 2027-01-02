/**
 * The free pass: choosing its show, telling two tickets apart, what it would
 * cover, and what it covers. Opening any of it uses nothing: only "Activate"
 * does. Web twin: `apps/web/components/ShowPass.tsx`.
 */

import React from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  passCoverage,
  passCutoff,
  passLead,
  passPlace,
  passWhen,
  PLAN_WORDS,
  type PassShow,
  type PlanStatus,
} from '@showbook/shared';
import { clockParts, parseClockInput } from '@/lib/clock-input';
import { toUserMessage } from '@/lib/errors';
import { useFeedback } from '@/lib/feedback';
import { ArrowRightLeft, ChevronRight, CircleCheck, CircleMinus, Clock3, Lock, ShieldCheck, Ticket } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { useRefreshSubscription } from '@/lib/useSubscription';
import { FormField } from './FormField';
import { ProButton, ProCard, ProLine, ProLink, ProNote, ProStep, ProText } from './ProParts';
import { SegmentedControl } from './SegmentedControl';

export function ShowPass({
  plan,
  showId,
  check,
  fromShow = false,
}: {
  plan: PlanStatus;
  showId?: string;
  check?: string;
  /** Opened from that show's page, so the list isn't behind it. */
  fromShow?: boolean;
}): React.JSX.Element {
  const router = useRouter();
  const { online } = useNetwork();
  const { showToast } = useFeedback();
  const refresh = useRefreshSubscription();
  const back = () => (router.canGoBack() ? router.back() : router.replace('/subscribe'));
  const shows = trpc.pass.shows.useQuery(undefined, { enabled: online && plan.passAvailable, refetchOnMount: 'always' });
  const claim = trpc.pass.claim.useMutation({
    onSuccess: async () => {
      await refresh();
      AccessibilityInfo.announceForAccessibility('Your pass is active.');
    },
    onError: (err) => {
      // Used on another phone: the screen says so.
      if (err.data?.code !== 'CONFLICT') {
        showToast({ kind: 'error', text: toUserMessage(err, "That didn't go through. Try again in a minute.") });
      }
      void refresh();
      void shows.refetch();
    },
  });

  if (plan.pass) {
    return !showId || plan.pass.id === showId ? (
      <Coverage plan={plan} show={plan.pass} active onBack={back} />
    ) : (
      <Taken show={plan.pass} elsewhere={claim.error?.data?.code === 'CONFLICT'} onBack={back} />
    );
  }
  if (!plan.passAvailable) return <Ended onBack={back} />;
  if (!shows.data) {
    return (
      <ProStep title={PLAN_WORDS.pickTitle} onBack={back} testID="pass-loading">
        {!online ? (
          <ProText size="body">Available when online</ProText>
        ) : shows.error ? (
          <ProLink label="Couldn't load your shows. Try again" onPress={() => void shows.refetch()} />
        ) : (
          <ProText size="body">Loading your shows…</ProText>
        )}
      </ProStep>
    );
  }
  if (check) return <CheckTicket key={check} showId={check} onBack={back} />;
  const show = shows.data.find(({ id, lookalike }) => id === showId && !lookalike);
  if (!show) return <Picker shows={shows.data} onBack={back} />;
  return (
    <Coverage
      plan={plan}
      show={show}
      busy={claim.isPending}
      onActivate={() => claim.mutate({ showId: show.id })}
      onBack={back}
      onAnother={fromShow ? () => router.replace('/pass') : back}
    />
  );
}

function Picker({ shows, onBack }: { shows: PassShow[]; onBack: () => void }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const router = useRouter();
  const same = shows.filter(({ lookalike }) => lookalike);
  return (
    <ProStep title={PLAN_WORDS.pickTitle} intro={PLAN_WORDS.pickIntro} onBack={onBack} testID="pass-picker">
      {same.length > 0 ? (
        <ProNote icon={ShieldCheck} title={PLAN_WORDS.lookalikeTitle} gold>
          {PLAN_WORDS.lookalike}
        </ProNote>
      ) : null}
      {shows.length > 0 ? (
        <View>
          {shows.map((show, index) => {
            const number = show.lookalike ? `Check saved ticket ${same.indexOf(show) + 1}` : null;
            return (
              <Pressable
                key={show.id}
                onPress={() =>
                  router.push({ pathname: '/pass', params: show.lookalike ? { check: show.id } : { show: show.id } })
                }
                accessibilityRole="button"
                accessibilityLabel={[passLead(show), show.title, passPlace(show), number].filter(Boolean).join(', ')}
                testID={`pass-show-${show.id}`}
                style={[styles.row, index > 0 && { borderTopWidth: 1, borderTopColor: colors.ruleStrong }]}
              >
                <View style={styles.fill}>
                  <Text style={[styles.lead, { color: colors.accentStrong }]}>{passLead(show)}</Text>
                  <Text style={[styles.rowTitle, { color: colors.ink }]}>{show.title}</Text>
                  <ProText>{passPlace(show)}</ProText>
                  {number ? <ProText>{number}</ProText> : null}
                </View>
                <ChevronRight size={20} color={colors.ink} strokeWidth={2} />
              </Pressable>
            );
          })}
        </View>
      ) : (
        <ProCard title={PLAN_WORDS.noShowsTitle} testID="pass-no-shows">
          <ProText size="body">{PLAN_WORDS.noShows}</ProText>
          <ProButton label={PLAN_WORDS.findShow} onPress={() => router.navigate('/discover')} />
        </ProCard>
      )}
      <ProLink label={PLAN_WORDS.keepFree} onPress={() => router.navigate('/me')} testID="pass-keep-free" />
    </ProStep>
  );
}

/** Two saved tickets read the same: the owner's own note and the paper ticket say which is which. */
function CheckTicket({ showId, onBack }: { showId: string; onBack: () => void }): React.JSX.Element | null {
  const router = useRouter();
  const utils = trpc.useUtils();
  const { online } = useNetwork();
  const { showToast } = useFeedback();
  const ticket = trpc.pass.ticket.useQuery({ showId }, { refetchOnMount: 'always' });
  const { colors } = useTheme().tokens;
  const [typed, setTyped] = React.useState<string | null>(null);
  const [chosen, setHalf] = React.useState<'AM' | 'PM' | null>(null);
  const [missing, setMissing] = React.useState(false);
  const save = trpc.pass.confirmStart.useMutation({
    onSuccess: async () => {
      // The show's own page says the time too.
      await Promise.all([utils.pass.invalidate(), utils.shows.invalidate()]);
      showToast({ kind: 'success', text: PLAN_WORDS.checkSaved });
    },
    onError: (err) =>
      showToast({ kind: 'error', text: toUserMessage(err, "That didn't go through. Try again in a minute.") }),
  });
  const found = ticket.data;
  const before = found?.time ? clockParts(found.time) : null;
  const text = typed ?? before?.text ?? '';
  const half = chosen ?? before?.half ?? 'PM';
  // It was told apart meanwhile, here or on the website.
  const settled = found === null && !ticket.isFetching && save.isIdle;
  React.useEffect(() => {
    if (settled) onBack();
    // Once: `onBack` is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  const submit = () => {
    const time = parseClockInput(text, half);
    setMissing(!time);
    if (!time) AccessibilityInfo.announceForAccessibility(PLAN_WORDS.checkMissing);
    // Not after someone has gone elsewhere.
    else save.mutate({ showId, time }, { onSuccess: onBack });
  };
  const { other } = found ?? {};
  return (
    <ProStep title={PLAN_WORDS.checkTitle} onBack={onBack} testID="pass-check">
      {ticket.isPending ? <ProText size="body">{online ? 'Loading…' : 'Available when online'}</ProText> : null}
      {ticket.error ? (
        <ProLink label="Couldn't load this ticket. Try again" onPress={() => void ticket.refetch()} />
      ) : null}
      {found ? (
        <>
          <ProCard title={found.show.title}>
            <ProText size="body">{found.show.place}</ProText>
            <View>
              <ProLine label="Date" value={found.show.day} last={!found.show.seat} />
              {found.show.seat ? <ProLine label="Seat" value={found.show.seat} last /> : null}
            </View>
            {found.show.note ? (
              <ProNote icon={Lock} title="Private note">
                {found.show.note}
              </ProNote>
            ) : null}
          </ProCard>
          <FormField
            label={['Start on your ticket', found.zone].filter(Boolean).join(' · ')}
            error={missing ? PLAN_WORDS.checkMissing : undefined}
          >
            <View style={styles.time}>
              <TextInput
                accessibilityLabel={['Start on your ticket', found.zone].filter(Boolean).join(', ')}
                value={text}
                onChangeText={(next) => {
                  setTyped(next);
                  setMissing(false);
                }}
                placeholder="7:30"
                placeholderTextColor={colors.faint}
                keyboardType="numbers-and-punctuation"
                returnKeyType="done"
                onSubmitEditing={submit}
                style={[
                  styles.input,
                  {
                    color: colors.ink,
                    backgroundColor: colors.surfaceRaised,
                    borderColor: missing ? colors.danger : 'transparent',
                  },
                ]}
                testID="pass-start"
              />
              <View style={styles.half}>
                <SegmentedControl
                  options={[
                    { value: 'AM', label: 'AM' },
                    { value: 'PM', label: 'PM' },
                  ]}
                  value={half}
                  onChange={setHalf}
                  testID="pass-half"
                />
              </View>
            </View>
          </FormField>
          <ProText>{PLAN_WORDS.checkNote}</ProText>
          <View style={styles.pair}>
            <View style={styles.fill}>
              <ProButton label="Save time" onPress={submit} loading={save.isPending} disabled={!online} testID="pass-save-time" />
            </View>
            <View style={styles.fill}>
              <ProButton label="Cancel" variant="secondary" onPress={onBack} disabled={save.isPending} testID="pass-cancel-time" />
            </View>
          </View>
          {other ? (
            <ProLink
              label="Check the other ticket"
              icon={ArrowRightLeft}
              onPress={() => router.setParams({ check: other })}
              testID="pass-other"
            />
          ) : null}
          <View>
            <ProText>{PLAN_WORDS.checkTwice}</ProText>
            <ProLink label="Open this show" onPress={() => router.push(`/show/${showId}`)} testID="pass-open-show" />
          </View>
        </>
      ) : null}
    </ProStep>
  );
}

/** What the pass would cover, or covers. */
function Coverage({
  plan,
  show,
  active = false,
  busy = false,
  onActivate,
  onBack,
  onAnother = onBack,
}: {
  plan: PlanStatus;
  show: PassShow;
  active?: boolean;
  busy?: boolean;
  onActivate?: () => void;
  onBack: () => void;
  onAnother?: () => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const router = useRouter();
  const { online } = useNetwork();
  const { lines, worthIt } = passCoverage(show, plan, active);
  const cutoff = passCutoff(show, active);
  return (
    <ProStep
      title={active ? PLAN_WORDS.activeTitle : PLAN_WORDS.passTitle}
      onBack={onBack}
      testID={active ? 'pass-active' : 'pass-preview'}
    >
      <ProCard title={show.title}>
        <ProText size="body">{passWhen(show)}</ProText>
        <ProText>{[show.place, show.seat].filter(Boolean).join(' · ')}</ProText>
        {active || worthIt ? (
          <ProNote icon={Clock3} title={cutoff.title} gold testID="pass-cutoff">
            {cutoff.detail}
          </ProNote>
        ) : null}
        {!active && show.typed ? (
          <>
            {show.note ? (
              <ProNote icon={Lock} title="Private note">
                {show.note}
              </ProNote>
            ) : null}
            <ProLink
              label={PLAN_WORDS.checkAgain}
              onPress={() => router.push({ pathname: '/pass', params: { check: show.id } })}
              testID="pass-change-time"
            />
          </>
        ) : null}
      </ProCard>
      {active || worthIt ? (
        lines.map(({ title, detail, included }) => (
          <View key={title} accessible style={styles.cover}>
            {included ? (
              <CircleCheck size={22} color={colors.accentStrong} strokeWidth={2} />
            ) : (
              <CircleMinus size={22} color={colors.accentStrong} strokeWidth={2} />
            )}
            <View style={styles.fill}>
              <Text style={[styles.rowTitle, { color: colors.ink }]}>{title}</Text>
              <ProText>{detail}</ProText>
            </View>
          </View>
        ))
      ) : (
        <ProText>{PLAN_WORDS.nothingExtra}</ProText>
      )}
      {active ? (
        <ProButton label="Show details" onPress={() => router.push(`/show/${show.id}`)} testID="pass-details" />
      ) : (
        <>
          {worthIt ? (
            <>
              <ProText>{PLAN_WORDS.once}</ProText>
              <ProButton
                label={PLAN_WORDS.activate}
                leftIcon={<Ticket size={18} color={colors.accentText} strokeWidth={2} />}
                onPress={onActivate ?? (() => undefined)}
                loading={busy}
                disabled={busy || !online}
                testID="pass-activate"
              />
            </>
          ) : null}
          <ProLink label={PLAN_WORDS.another} onPress={onAnother} testID="pass-another" />
        </>
      )}
    </ProStep>
  );
}

/** The pass is on another show. `elsewhere` when this one was just tried. */
function Taken({ show, elsewhere, onBack }: { show: PassShow; elsewhere: boolean; onBack: () => void }): React.JSX.Element {
  const router = useRouter();
  return (
    <ProStep title={PLAN_WORDS.takenTitle} onBack={onBack} testID="pass-taken">
      <ProCard title={elsewhere ? PLAN_WORDS.takenElsewhere : show.title}>
        <ProText size="body">{[elsewhere ? show.title : null, passWhen(show)].filter(Boolean).join(' · ')}</ProText>
        <ProText>{PLAN_WORDS.taken}</ProText>
        <ProButton label="View covered show" onPress={() => router.push(`/show/${show.id}`)} testID="pass-view-covered" />
        <ProLink label={PLAN_WORDS.stay} onPress={() => router.navigate('/me')} />
      </ProCard>
    </ProStep>
  );
}

function Ended({ onBack }: { onBack: () => void }): React.JSX.Element {
  const router = useRouter();
  return (
    <ProStep title={PLAN_WORDS.endedTitle} onBack={onBack} testID="pass-ended">
      <ProCard title={PLAN_WORDS.endedLead}>
        <ProText size="body">{PLAN_WORDS.ended}</ProText>
        <ProButton label="Open logbook" onPress={() => router.navigate('/shows')} />
        <ProLink label="Compare plans" onPress={() => router.navigate('/subscribe')} />
      </ProCard>
    </ProStep>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 14, minHeight: 44 },
  lead: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 22 },
  rowTitle: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 21 },
  cover: { flexDirection: 'row', gap: 14 },
  time: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: 16,
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.body.fontSize,
  },
  half: { width: 132 },
  pair: { flexDirection: 'row', gap: 12 },
});
