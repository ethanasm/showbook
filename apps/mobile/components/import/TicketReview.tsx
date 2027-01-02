/**
 * The review of one ticket before it is added: what it says, which show it is
 * for and what adding it changes. Nothing is saved before the button says so.
 * A forwarded email (`app/integrations/ticket/[id].tsx`) and a pass shared from
 * Apple Wallet (`app/integrations/wallet.tsx`) both use it. Web twin:
 * `apps/web/components/import/TicketReviewPage.tsx`.
 *
 * Saves go straight to the server, not through the offline outbox: whether
 * the ticket matches a show is decided there, so a save that waited could be
 * answering an old question. Offline the screen says so instead.
 */

import React from 'react';
import { AccessibilityInfo, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  draftErrors,
  draftOf,
  editsOf,
  emailSays,
  formatClockTime,
  hasAdds,
  IMPORT_WORDS,
  InputMaxLength,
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
  type TicketSource,
} from '@showbook/shared';

import { DateField } from '../DateField';
import { FormField } from '../FormField';
import { Button } from '../design-system';
import {
  ImportChoice,
  ImportDetails,
  ImportHeading,
  ImportLink,
  ImportNote,
  ImportSource,
  ImportTicketCard,
} from './ImportParts';
import { BackButton } from '../settings/SettingsList';
import { normalizeDateInput } from '@/lib/dateInput';
import { CircleCheck, CirclePlus, Clock, Info, Pencil, StickyNote, type LucideIcon } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';

/** Wide enough for the ticket beside its details. */
const SIDE_BY_SIDE = 740;

/** What the person answered so far. It is only sent with the save. */
export interface TicketAnswers {
  edits: TicketDraftEdits;
  /** The saved show they say it is for, or "new" for none of them. */
  choice?: string;
}

/** A ticket on its way in, and how it is saved: a forwarded email's or a Wallet pass's. */
export interface TicketIntake {
  source: TicketSource;
  /** Where it came from, under the ticket. */
  from: { Icon: LucideIcon; title: string; text: string };
  /** Asked again when the page comes back into view. */
  lookAgain: () => void;
  /** What is on screen is from before the last answer. */
  stale: boolean;
  saving: boolean;
  /** Turning it down for good is being saved. */
  skipping?: boolean;
  /** Why the save didn't work, in the person's words. */
  problem: string | null;
  /** They changed an answer: the last save's outcome says nothing about it. */
  onChange: () => void;
  onSave: () => void;
  onLeave: () => void;
  /** Not wanted on the show that has it already. */
  onSkip: () => void;
  /** Said when there is no connection. */
  offline: string;
  /** Whether it can be for another show than the one it is on. */
  movable: boolean;
  /** The Add form, filled in from the ticket. */
  onByHand?: () => void;
}

/** The page around the review, and around what is shown instead of it. */
export const TicketFrame = React.forwardRef<
  React.ComponentRef<typeof ScrollView>,
  {
    title: string;
    intro: string;
    onBack: () => void;
    onWidth?: (width: number) => void;
    heading?: React.Ref<React.ComponentRef<typeof Text>>;
    children?: React.ReactNode;
  }
>(function TicketFrame({ title, intro, onBack, onWidth, heading, children }, scroller) {
  const { colors } = useTheme().tokens;
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.root, { backgroundColor: colors.bg, paddingTop: insets.top }]}
      onLayout={(e) => onWidth?.(e.nativeEvent.layout.width)}
    >
      <ScrollView
        ref={scroller}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: 40 + insets.bottom }]}
      >
        <View style={styles.column} testID="content-column">
          <BackButton testID="import-back" onPress={onBack} />
          <View>
            <Text ref={heading} accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
              {title}
            </Text>
            {intro ? <Text style={[styles.intro, { color: colors.muted }]}>{intro}</Text> : null}
          </View>
          {children}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
});

/** What is shown when there is no ticket to review, with its way out. */
export function TicketGone({
  title,
  intro,
  onBack,
  children,
}: {
  title: string;
  intro: string;
  onBack: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <TicketFrame title={title} intro={intro} onBack={onBack}>
      <View style={styles.actions}>{children}</View>
    </TicketFrame>
  );
}

export function TicketReviewPage({
  intake,
  review,
  answers,
  onAnswers,
}: {
  intake: TicketIntake;
  review: TicketReview;
  answers: TicketAnswers;
  onAnswers: (answers: TicketAnswers) => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const router = useRouter();
  const network = useNetwork();
  const { edits, choice } = answers;

  const [width, setWidth] = React.useState(0);
  const [mode, setMode] = React.useState<'review' | 'edit' | 'time'>('review');

  // Each question starts at its own top, not where the last one was scrolled to.
  const scroller = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  const heading = React.useRef<React.ComponentRef<typeof Text>>(null);
  const { step } = review;
  const asked = React.useRef<string | null>(null);
  React.useEffect(() => {
    scroller.current?.scrollTo({ y: 0, animated: false });
    // VoiceOver goes to the new question too, but not on the way in.
    if (Platform.OS !== 'web' && asked.current && heading.current)
      AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus');
    asked.current = step;
  }, [mode, step]);

  // Back from editing the saved show, what this page says may be out of date.
  const left = React.useRef(false);
  const lookAgain = React.useRef(intake.lookAgain);
  lookAgain.current = intake.lookAgain;
  useFocusEffect(
    React.useCallback(() => {
      if (left.current) lookAgain.current();
      return () => {
        left.current = true;
      };
    }, []),
  );

  const busy = intake.saving || intake.skipping || intake.stale || !network.online;
  const leave = intake.onLeave;
  // Only a forwarded ticket waits. A pass is shared again.
  const later = intake.source === 'wallet' ? 'Cancel' : IMPORT_WORDS.later;
  const decide = (next: string | null) => {
    intake.onChange();
    onAnswers({ edits, ...(next && { choice: next }) });
  };
  const change = (next: TicketDraftEdits) => {
    intake.onChange();
    onAnswers({ edits: { ...edits, ...next }, ...(choice && !movesShow(next) && { choice }) });
    setMode('review');
  };

  const picking = mode === 'time' || (review.step === 'time' && mode !== 'edit');
  const copy = picking
    ? {
        title: 'Which performance?',
        intro: mode === 'time' ? 'Check the start on your ticket.' : reviewCopy(review, intake.source).intro,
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
      : reviewCopy(review, intake.source);
  const fills = hasAdds(review);
  // Nothing in it goes on the show, so what is saved is what there is to edit,
  // unless a correction to the ticket led here.
  const settled = review.step === 'same' || (review.step === 'differs' && !fills);
  // The saved show has its ticket, so this one can be turned down for good.
  const optional = fills && (review.step === 'adds' || review.step === 'differs');
  const saved =
    review.shows.length === 1 && !picking && review.step !== 'which' ? review.shows[0]! : null;
  const otherTime = review.times.length > 1;
  const wide = width >= SIDE_BY_SIDE;

  const body = () => {
    if (mode === 'edit') {
      return <EditForm review={review} onCancel={() => setMode('review')} onSave={change} />;
    }
    if (picking) return <TimePicker review={review} busy={busy} later={later} onLater={leave} onPick={(time) => change({ time })} onOther={() => setMode('edit')} />;
    if (review.step === 'date') return <DateForm busy={busy} missing={intake.source === 'wallet' ? 'Enter the date.' : 'Enter the date, or decide later.'} later={later} onLater={leave} onSave={(date) => change({ date })} />;
    if (review.step === 'which') return <ShowPicker review={review} busy={busy} later={later} onLater={leave} onPick={decide} />;
    return (
      <>
        <ImportDetails
          title={settled ? IMPORT_WORDS.saved : IMPORT_WORDS.details}
          rows={reviewDetails(review.result)}
          disabled={intake.stale}
          onEdit={() => (settled && saved && Object.keys(edits).length === 0 ? router.push(`/show/${saved.id}/edit`) : setMode('edit'))}
        />
        {review.conflicts ? (
          <ImportNote Icon={intake.from.Icon} title={IMPORT_WORDS.inEmail} text={emailSays(review.ticket)} />
        ) : null}
        <View style={styles.actions}>
          <Button
            label={optional && intake.source === 'email' ? 'Skip' : later}
            variant="secondary"
            disabled={busy && optional}
            onPress={() => (optional ? intake.onSkip() : leave())}
          />
          <Button
            label={copy.save ?? ''}
            testID="import-save"
            loading={intake.saving}
            disabled={busy}
            onPress={intake.onSave}
            style={styles.main}
          />
        </View>
        {otherTime ? (
          <ImportLink
            Icon={Clock}
            label={IMPORT_WORDS.otherTime}
            disabled={intake.stale}
            onPress={() => setMode('time')}
            testID="import-other-time"
          />
        ) : null}
        {intake.movable && saved && (settled || !(otherTime && saved.time)) ? (
          <ImportLink
            Icon={CirclePlus}
            label={IMPORT_WORDS.different}
            disabled={busy}
            onPress={() => decide('new')}
            testID="import-different"
          />
        ) : null}
        {review.step === 'new' && intake.onByHand ? (
          <ImportLink Icon={Pencil} label={IMPORT_WORDS.otherKind} disabled={busy} onPress={intake.onByHand} testID="import-by-hand" />
        ) : null}
        {intake.source === 'wallet' ? (
          <Text style={[styles.keep, { color: colors.muted }]}>{IMPORT_WORDS.keepPass}</Text>
        ) : null}
      </>
    );
  };

  return (
    <TicketFrame
      ref={scroller}
      heading={heading}
      onWidth={setWidth}
      title={copy.title}
      intro={copy.intro}
      onBack={() => (mode !== 'review' ? setMode('review') : choice ? decide(null) : leave())}
    >
      <View style={[styles.cols, wide && styles.colsWide]} testID={`import-step-${picking ? 'time' : review.step}`}>
        <View style={[styles.stack, wide && styles.side]}>
          <ImportTicketCard
            {...reviewHeader(picking ? { ...review, step: 'time' } : review)}
            kind={saved?.kind ?? review.ticket.kind}
          />
          <ImportSource {...intake.from} />
          {saved?.notes ? <ImportNote Icon={StickyNote} label={IMPORT_WORDS.note} text={saved.notes} /> : null}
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
              {intake.offline}
            </Text>
          ) : intake.problem && !busy ? (
            <Text accessibilityRole="alert" style={[styles.sourceTitle, { color: colors.danger }]}>
              {intake.problem}
            </Text>
          ) : null}
        </View>
      </View>
    </TicketFrame>
  );
}

interface PickerProps {
  review: TicketReview;
  busy: boolean;
  onPick: (value: string) => void;
  later: string;
  onLater: () => void;
}

/** Which saved show it is for. The page after it says what that would change. */
function ShowPicker({ review, busy, onPick, later, onLater }: PickerProps): React.JSX.Element {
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
        <Button label={later} variant="secondary" onPress={onLater} />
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
  later,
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
        <Button label={later} variant="secondary" onPress={onLater} />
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
  missing,
  later,
  onLater,
}: {
  busy: boolean;
  onSave: (date: string) => void;
  /** Said when it is left empty. */
  missing: string;
  later: string;
  onLater: () => void;
}): React.JSX.Element {
  const [date, setDate] = React.useState('');
  const [error, setError] = React.useState<string | undefined>();
  return (
    <>
      <DateField label="Date of the show" value={date} onChange={setDate} error={error} testID="import-date" />
      <View style={styles.actions}>
        <Button label={later} variant="secondary" onPress={onLater} />
        <Button
          label={IMPORT_WORDS.review}
          testID="import-continue"
          disabled={busy}
          onPress={() => {
            const iso = normalizeDateInput(date);
            const problem = iso ? validateShowDate(iso) : missing;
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
        maxLength={InputMaxLength.seat}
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
  cols: { gap: 12 },
  colsWide: { flexDirection: 'row', alignItems: 'flex-start', gap: 32 },
  stack: { gap: 12 },
  side: { flex: 0.91, minWidth: 0 },
  box: { flex: 1.09, minWidth: 0, padding: 24, borderWidth: 1, borderRadius: RADII.md },
  sourceTitle: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 21 },
  keep: { fontFamily: 'Figtree 400', fontSize: 13, lineHeight: 19 },
  choices: { gap: 12 },
  pair: { flexDirection: 'row', gap: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 4 },
  main: { flexGrow: 1 },
});
