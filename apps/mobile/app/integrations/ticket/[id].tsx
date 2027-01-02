/**
 * One forwarded ticket: what it says, which show it is for and what adding
 * it changes. Nothing is saved before the button says so. Web twin:
 * `apps/web/components/import/TicketReviewPage.tsx`.
 *
 * Saves go straight to the server, not through the offline outbox: whether
 * the ticket matches a show is decided there, so a save that waited could be
 * answering an old question. Offline the screen says so instead.
 */

import React from 'react';
import { AccessibilityInfo, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  closedCopy,
  draftErrors,
  draftOf,
  editsOf,
  emailSays,
  formatClockTime,
  hasAdds,
  IMPORT_WORDS,
  localIsoDate,
  movesShow,
  reviewCopy,
  reviewDetails,
  reviewHeader,
  reviewTime,
  showWhen,
  timeDetail,
  validateShowDate,
  type TicketDraft,
  type TicketDraftEdits,
  type TicketReview,
} from '@showbook/shared';

import { DateField } from '../../../components/DateField';
import { FormField } from '../../../components/FormField';
import { OfflineEmptyState } from '../../../components/OfflineEmptyState';
import { Button } from '../../../components/design-system';
import {
  ImportChoice,
  ImportDetails,
  ImportHeading,
  ImportLink,
  ImportNote,
  ImportTicketCard,
} from '../../../components/import/ImportParts';
import { BackButton } from '../../../components/settings/SettingsList';
import { normalizeDateInput } from '@/lib/dateInput';
import { FORWARDING_ROUTE } from '@/lib/email-forwarding';
import { CircleCheck, CirclePlus, Clock, Info, Mail, StickyNote } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

/** Wide enough for the ticket beside its details. */
const SIDE_BY_SIDE = 740;

export default function TicketReviewScreen(): React.JSX.Element {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme().tokens;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const network = useNetwork();
  const utils = trpc.useUtils();

  const [width, setWidth] = React.useState(0);
  const [edits, setEdits] = React.useState<TicketDraftEdits>({});
  // The saved show they say it is for, or "new" for none of them.
  const [choice, setChoice] = React.useState<string | null>(null);
  const [mode, setMode] = React.useState<'review' | 'edit' | 'time'>('review');

  const query = trpc.emailForwarding.review.useQuery(
    { id, edits, ...(choice && { choice }) },
    // The ticket stays on screen while the answer to a change is fetched.
    { placeholderData: (before) => before, retry: false, enabled: network.online },
  );
  const review = query.data?.open ? query.data : null;

  // Each question starts at its own top, not where the last one was scrolled to.
  const scroller = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  const heading = React.useRef<React.ComponentRef<typeof Text>>(null);
  const step = review?.step;
  const asked = React.useRef(step);
  React.useEffect(() => {
    scroller.current?.scrollTo({ y: 0, animated: false });
    // VoiceOver goes to the new question too, but not on the way in.
    if (Platform.OS !== 'web' && asked.current && heading.current)
      AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus');
    asked.current = step;
  }, [mode, step]);

  // Back from editing the saved show, what this page says may be out of date.
  const left = React.useRef(false);
  const again = utils.emailForwarding.review.invalidate;
  const lookAgain = React.useRef(again);
  lookAgain.current = again;
  useFocusEffect(
    React.useCallback(() => {
      if (left.current) void lookAgain.current();
      return () => {
        left.current = true;
      };
    }, []),
  );

  const refresh = () =>
    Promise.all([utils.emailForwarding.invalidate(), utils.shows.invalidate()]);
  const leave = () => (router.canGoBack() ? router.back() : router.replace(FORWARDING_ROUTE));
  const save = trpc.emailForwarding.importTickets.useMutation({
    onSuccess: (result) => {
      void refresh();
      const showId = result.showIds[id];
      if (showId) router.replace(`/show/${showId}`);
    },
    // No answer doesn't mean it wasn't saved: look again.
    onError: () => void refresh(),
  });
  const dismiss = trpc.emailForwarding.dismiss.useMutation({
    onSuccess: () => {
      void refresh();
      const show = review?.shows[0];
      if (show) router.replace(`/show/${show.id}`);
      else leave();
    },
    onError: () => void refresh(),
  });
  const busy = save.isPending || dismiss.isPending || query.isPlaceholderData || !network.online;

  const decide = (next: string | null) => {
    save.reset();
    setChoice(next);
  };
  const change = (next: TicketDraftEdits) => {
    setEdits({ ...edits, ...next });
    save.reset();
    if (movesShow(next)) setChoice(null);
    setMode('review');
  };
  // The server saves this only if it is still what the page shows.
  const add = () =>
    review &&
    save.mutate({
      ids: [id],
      edits: { [id]: edits },
      ...(choice && { choices: { [id]: choice } }),
      reviewed: { [id]: review.seen },
      clientToday: localIsoDate(),
    });

  const frame = (title: string, intro: string, body: React.ReactNode) => (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.root, { backgroundColor: colors.bg, paddingTop: insets.top }]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      <ScrollView
        ref={scroller}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: 40 + insets.bottom }]}
      >
        <View style={styles.column} testID="content-column">
          <BackButton
            testID="import-back"
            onPress={() => (mode !== 'review' ? setMode('review') : choice ? decide(null) : leave())}
          />
          <View>
            <Text ref={heading} accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
              {title}
            </Text>
            {intro ? <Text style={[styles.intro, { color: colors.muted }]}>{intro}</Text> : null}
          </View>
          {body}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );

  if (!review) {
    if (!network.online) {
      return frame(
        IMPORT_WORDS.review,
        '',
        <OfflineEmptyState
          title="Ticket review needs a connection"
          subtitle="The ticket is still waiting. It loads when you are back online."
        />,
      );
    }
    if (query.isPending) return frame(IMPORT_WORDS.review, 'Opening your ticket…', null);
    const showId = query.data && !query.data.open ? query.data.showId : null;
    const closed = closedCopy(query.data?.open === false ? query.data.status : undefined);
    const broken = query.error !== null && query.error.data?.code !== 'NOT_FOUND';
    return frame(
      broken ? 'We couldn’t open this ticket' : closed.title,
      broken ? 'It is still waiting, and your shows are unchanged.' : closed.intro,
      <View style={styles.actions}>
        <Button label="Ticket emails" variant="secondary" onPress={() => router.replace(FORWARDING_ROUTE)} />
        {showId ? (
          <Button label="View show" onPress={() => router.replace(`/show/${showId}`)} style={styles.main} />
        ) : broken ? (
          <Button label="Try again" onPress={() => void query.refetch()} style={styles.main} />
        ) : null}
      </View>,
    );
  }

  const picking = mode === 'time' || (review.step === 'time' && mode !== 'edit');
  const copy = picking
    ? {
        title: 'Which performance?',
        intro: mode === 'time' ? 'Check the start on your ticket.' : reviewCopy(review).intro,
        notice: null,
        save: null,
      }
    : mode === 'edit'
      ? {
          title: 'Edit ticket details',
          intro: IMPORT_WORDS.editIntro,
          notice: null,
          save: null,
        }
      : reviewCopy(review);
  const fills = hasAdds(review);
  // Nothing in it goes on the show, so what is saved is what there is to edit,
  // unless a correction to the ticket led here.
  const settled = review.step === 'same' || (review.step === 'differs' && !fills);
  // The saved show has its ticket, so this one can be turned down for good.
  const optional = fills && (review.step === 'adds' || review.step === 'differs');
  const saved =
    review.shows.length === 1 && !picking && review.step !== 'which' ? review.shows[0]! : null;
  const otherTime = review.times.length > 1;
  const problem =
    save.error || dismiss.error
      ? IMPORT_WORDS.unsure
      : save.data?.missing
        ? 'This ticket was added or dismissed somewhere else.'
        : save.data?.changed
          ? IMPORT_WORDS.changed
          : save.data?.failed
            ? IMPORT_WORDS.failed
            : null;
  const wide = width >= SIDE_BY_SIDE;

  const body = () => {
    if (mode === 'edit') {
      return <EditForm review={review} onCancel={() => setMode('review')} onSave={change} />;
    }
    if (picking) return <TimePicker review={review} busy={busy} onLater={leave} onPick={(time) => change({ time })} onOther={() => setMode('edit')} />;
    if (review.step === 'date') return <DateForm busy={busy} onLater={leave} onSave={(date) => change({ date })} />;
    if (review.step === 'which') return <ShowPicker review={review} busy={busy} onLater={leave} onPick={decide} />;
    return (
      <>
        <ImportDetails
          title={settled ? IMPORT_WORDS.saved : IMPORT_WORDS.details}
          rows={reviewDetails(review.result)}
          disabled={query.isPlaceholderData}
          onEdit={() => (settled && saved && Object.keys(edits).length === 0 ? router.push(`/show/${saved.id}/edit`) : setMode('edit'))}
        />
        {review.conflicts ? (
          <ImportNote Icon={Mail} title={IMPORT_WORDS.inEmail} text={emailSays(review.ticket)} />
        ) : null}
        {otherTime ? (
          <ImportLink
            Icon={Clock}
            label={IMPORT_WORDS.otherTime}
            disabled={query.isPlaceholderData}
            onPress={() => setMode('time')}
            testID="import-other-time"
          />
        ) : null}
        {saved && (settled || !(otherTime && saved.time)) ? (
          <ImportLink
            Icon={CirclePlus}
            label={IMPORT_WORDS.different}
            disabled={busy}
            onPress={() => decide('new')}
            testID="import-different"
          />
        ) : null}
        <View style={styles.actions}>
          <Button
            label={optional ? 'Skip' : IMPORT_WORDS.later}
            variant="secondary"
            disabled={busy && optional}
            onPress={() => (optional ? dismiss.mutate({ ids: [id] }) : leave())}
          />
          <Button
            label={copy.save ?? ''}
            testID="import-save"
            loading={save.isPending}
            disabled={busy}
            onPress={add}
            style={styles.main}
          />
        </View>
      </>
    );
  };

  return frame(
    copy.title,
    copy.intro,
    <View style={[styles.cols, wide && styles.colsWide]} testID={`import-step-${picking ? 'time' : review.step}`}>
      <View style={[styles.stack, wide && styles.side]}>
        <ImportTicketCard
          {...reviewHeader(picking ? { ...review, step: 'time' } : review)}
          kind={saved?.kind ?? review.ticket.kind}
        />
        <View style={styles.source}>
          <View style={[styles.sourceIcon, { backgroundColor: colors.surfaceRaised }]}>
            <Mail size={21} color={colors.ink} strokeWidth={2} />
          </View>
          <View style={styles.sourceText}>
            <Text style={[styles.sourceTitle, { color: colors.ink }]}>{IMPORT_WORDS.source}</Text>
            <Text style={[styles.text, { color: colors.muted }]}>
              Received{' '}
              {new Date(review.receivedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
            </Text>
          </View>
        </View>
        {saved?.notes ? <ImportNote Icon={StickyNote} title={IMPORT_WORDS.note} text={saved.notes} /> : null}
      </View>
      <View
        style={[
          styles.stack,
          wide && [styles.box, { backgroundColor: colors.surface, borderColor: colors.ruleStrong }],
        ]}
      >
        {copy.notice ? (
          <ImportNote
            Icon={copy.notice.tone === 'ok' ? CircleCheck : Info}
            tone={copy.notice.tone}
            title={copy.notice.title}
            text={copy.notice.text}
          />
        ) : null}
        {body()}
        {!network.online ? (
          <Text accessibilityRole="alert" style={[styles.sourceTitle, { color: colors.muted }]}>
            You’re offline. The ticket is still waiting.
          </Text>
        ) : problem && !busy ? (
          <Text accessibilityRole="alert" style={[styles.sourceTitle, { color: colors.danger }]}>
            {problem}
          </Text>
        ) : null}
      </View>
    </View>,
  );
}

interface PickerProps {
  review: TicketReview;
  busy: boolean;
  onPick: (value: string) => void;
  onLater: () => void;
}

/** Which saved show it is for. The page after it says what that would change. */
function ShowPicker({ review, busy, onPick, onLater }: PickerProps): React.JSX.Element {
  const [picked, setPicked] = React.useState<string | null>(null);
  return (
    <>
      <View accessibilityRole="radiogroup" style={styles.choices}>
        {review.shows.map((show) => (
          <ImportChoice
            key={show.id}
            checked={picked === show.id}
            onPick={() => setPicked(show.id)}
            label={showWhen(show)}
            detail={[show.title, show.venueName, show.seat].filter(Boolean).join(', ')}
          />
        ))}
        <ImportChoice
          checked={picked === 'new'}
          onPick={() => setPicked('new')}
          label="None of these"
          detail="Add it as a separate show."
        />
      </View>
      <View style={styles.actions}>
        <Button label={IMPORT_WORDS.later} variant="secondary" onPress={onLater} />
        <Button
          label={IMPORT_WORDS.review}
          testID="import-continue"
          disabled={!picked || busy}
          onPress={() => picked && onPick(picked)}
          style={styles.main}
        />
      </View>
    </>
  );
}

/** Nothing is picked to start with: a guess here is a show at the wrong time. */
function TimePicker({
  review,
  busy,
  onPick,
  onLater,
  onOther,
}: PickerProps & { onOther: () => void }): React.JSX.Element {
  const [time, setTime] = React.useState<string | null>(null);
  return (
    <>
      <ImportHeading>{showWhen({ date: review.ticket.date, time: null, timeZone: null })}</ImportHeading>
      <View accessibilityRole="radiogroup" style={styles.choices}>
        {review.times.map((option) => (
          <ImportChoice
            key={option.time}
            checked={time === option.time}
            onPick={() => setTime(option.time)}
            label={reviewTime(option.time, option.timeZone)}
            detail={timeDetail(review, option.time)}
            testID={`import-time-${option.time}`}
          />
        ))}
      </View>
      <ImportLink
        Icon={Clock}
        label={IMPORT_WORDS.unlistedTime}
        disabled={busy}
        onPress={onOther}
        testID="import-unlisted-time"
      />
      <View style={styles.actions}>
        <Button label={IMPORT_WORDS.later} variant="secondary" onPress={onLater} />
        <Button
          label={IMPORT_WORDS.review}
          testID="import-continue"
          disabled={!time || busy}
          onPress={() => time && onPick(time)}
          style={styles.main}
        />
      </View>
    </>
  );
}

function DateForm({
  busy,
  onSave,
  onLater,
}: {
  busy: boolean;
  onSave: (date: string) => void;
  onLater: () => void;
}): React.JSX.Element {
  const [date, setDate] = React.useState('');
  const [error, setError] = React.useState<string | undefined>();
  return (
    <>
      <DateField label="Date of the show" value={date} onChange={setDate} error={error} testID="import-date" />
      <View style={styles.actions}>
        <Button label={IMPORT_WORDS.later} variant="secondary" onPress={onLater} />
        <Button
          label={IMPORT_WORDS.review}
          testID="import-continue"
          disabled={busy}
          onPress={() => {
            const iso = normalizeDateInput(date);
            const problem = iso ? validateShowDate(iso) : 'Enter the date, or decide later.';
            setError(problem ?? undefined);
            if (!problem) onSave(iso);
          }}
          style={styles.main}
        />
      </View>
    </>
  );
}

function EditForm({
  review,
  onSave,
  onCancel,
}: {
  review: TicketReview;
  onSave: (edits: TicketDraftEdits) => void;
  onCancel: () => void;
}): React.JSX.Element {
  // A second email can add to the ticket while this is open. Only what is typed here may win over that.
  const [opened] = React.useState(review);
  const [draft, setDraft] = React.useState<TicketDraft>(() => {
    const from = draftOf(opened);
    return { ...from, time: formatClockTime(from.time) };
  });
  const [tried, setTried] = React.useState(false);
  const set = (key: keyof TicketDraft) => (value: string) => setDraft((d) => ({ ...d, [key]: value }));
  // A date still being typed is only turned into one when its field is left.
  const ready = { ...draft, date: normalizeDateInput(draft.date) };
  const errors = tried ? draftErrors(ready) : {};
  return (
    <>
      <DateField label="Date" value={draft.date} onChange={set('date')} error={errors.date} testID="import-edit-date" />
      <FormField
        label="Start, venue time"
        value={draft.time}
        onChangeText={set('time')}
        placeholder="7:30 PM"
        error={errors.time}
        testID="import-edit-time"
      />
      <FormField
        label="Seat"
        value={draft.seat}
        onChangeText={set('seat')}
        maxLength={200}
        testID="import-edit-seat"
      />
      <View style={styles.pair}>
        <FormField
          label="Tickets"
          flex={1}
          value={draft.ticketCount}
          onChangeText={set('ticketCount')}
          keyboardType="number-pad"
          error={errors.ticketCount}
          testID="import-edit-count"
        />
        <FormField
          label="Total paid for all"
          flex={2}
          value={draft.price}
          onChangeText={set('price')}
          keyboardType="decimal-pad"
          placeholder="Unknown"
          error={errors.price}
          testID="import-edit-price"
        />
      </View>
      <View style={styles.actions}>
        <Button label="Cancel" variant="secondary" onPress={onCancel} />
        <Button
          label="Review changes"
          testID="import-edit-save"
          onPress={() => {
            setTried(true);
            if (Object.keys(draftErrors(ready)).length === 0) onSave(editsOf(opened, ready));
          }}
          style={styles.main}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 8 },
  column: { width: '100%', maxWidth: 1080, alignSelf: 'center', gap: 16 },
  title: { fontFamily: 'Figtree 800', fontSize: 31, lineHeight: 35, letterSpacing: -1.1 },
  intro: { fontFamily: 'Figtree 400', fontSize: 16, lineHeight: 23, marginTop: 6 },
  cols: { gap: 18 },
  colsWide: { flexDirection: 'row', alignItems: 'flex-start', gap: 32 },
  stack: { gap: 16 },
  side: { flex: 0.91, minWidth: 0 },
  box: { flex: 1.09, minWidth: 0, padding: 24, borderWidth: 1, borderRadius: RADII.md },
  source: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sourceIcon: {
    width: 44,
    height: 44,
    borderRadius: RADII.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sourceText: { flex: 1, minWidth: 0 },
  sourceTitle: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 21 },
  text: { fontFamily: 'Figtree 400', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 21 },
  choices: { gap: 12 },
  pair: { flexDirection: 'row', gap: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 4 },
  main: { flexGrow: 1 },
});
