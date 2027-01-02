/**
 * A flyer, from the photo to a watch: read it, check what it says, then look
 * at what is saved for it already. Nothing is saved before the last button,
 * and never as a ticket. Web twin: `apps/web/components/import/FlyerPage.tsx`.
 *
 * Like the ticket review, it saves straight to the server and not through the
 * offline outbox: what the flyer matches is decided there.
 */

import React from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  checkFlyer,
  FLYER_WORDS,
  flyerCopy,
  flyerForm,
  flyerHeader,
  flyerIntro,
  flyerWatch,
  IMPORT_WORDS,
  localIsoDate,
  moveToStop,
  reviewDay,
  reviewTime,
  showWhen,
  stopLabel,
  type CheckedFlyer,
  type FlyerForm,
  type FlyerKind,
  type FlyerProblems,
} from '@showbook/shared';

import { AiConsentPanel, useAiConsent } from '../../components/AiConsent';
import { DailyLimitNotice } from '../../components/DailyLimitNotice';
import { FormField, type FormFieldProps } from '../../components/FormField';
import { OfflineEmptyState } from '../../components/OfflineEmptyState';
import { SegmentedControl } from '../../components/SegmentedControl';
import { Button } from '../../components/design-system';
import {
  ImportChoice,
  ImportHeading,
  ImportLink,
  ImportNote,
  ImportSource,
  ImportTicketCard,
} from '../../components/import/ImportParts';
import { BackButton } from '../../components/settings/SettingsList';
import { getDailyLimit } from '@/lib/daily-limit';
import { pickFestivalImage, type PickedFestivalImage } from '@/lib/festival-lineup/pickFestivalImage';
import { ChevronRight, Eye, Image as ImageIcon, Info, Link2, MapPin, RefreshCcw, ScanLine, StickyNote, type LucideIcon } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { newPlacesSessionToken as newId } from '@/lib/places-token';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

/** Wide enough for the flyer beside the form. */
const SIDE_BY_SIDE = 740;

const KINDS: { value: FlyerKind; label: string }[] = [
  { value: 'concert', label: 'Concert' },
  { value: 'theatre', label: 'Theatre' },
  { value: 'comedy', label: 'Comedy' },
  { value: 'festival', label: 'Festival' },
];

export default function FlyerScreen(): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const network = useNetwork();
  const utils = trpc.useUtils();
  const consent = useAiConsent();

  const [width, setWidth] = React.useState(0);
  const [photo, setPhoto] = React.useState<PickedFestivalImage | null>(null);
  const [form, setForm] = React.useState<FlyerForm | null>(null);
  const [stop, setStop] = React.useState<number | null>(null);
  const [problems, setProblems] = React.useState<FlyerProblems>({});
  const [checked, setChecked] = React.useState<CheckedFlyer | null>(null);
  const [picked, setPicked] = React.useState<string | null>(null);
  const [pickedShow, setPickedShow] = React.useState<string | null>(null);
  // One id for the watch, so a second try after a lost answer makes one show.
  const [watchId, setWatchId] = React.useState('');
  // An answer that comes after Cancel belongs to no screen.
  const turn = React.useRef(0);
  const choosing = React.useRef(false);

  const read = trpc.enrichment.readFlyer.useMutation({ networkMode: 'always', meta: { dailyLimitToast: false } });
  const review = trpc.enrichment.reviewFlyer.useQuery(
    checked
      ? { title: checked.title, date: checked.date, venue: checked.venue, city: checked.city, time: checked.time }
      : (undefined as never),
    { enabled: checked !== null && network.online, retry: 1, staleTime: 0, gcTime: 0 },
  );
  const open = async (showId: string) => {
    await utils.shows.invalidate();
    router.replace(`/show/${showId}`);
  };
  const create = trpc.shows.create.useMutation({ networkMode: 'always', onSuccess: () => open(watchId) });
  const link = trpc.enrichment.linkFlyer.useMutation({
    networkMode: 'always',
    onSuccess: (_, { showId }) => open(showId),
    onError: () => void review.refetch(),
  });
  const busy = create.isPending || link.isPending || create.isSuccess || link.isSuccess;
  const off = busy || !network.online;

  const phase = checked ? 'review' : form ? 'check' : read.isPending ? 'reading' : 'scan';
  const scroller = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  React.useEffect(() => {
    scroller.current?.scrollTo({ y: 0, animated: false });
  }, [phase]);

  const send = async (base64: string) => {
    const mine = ++turn.current;
    try {
      const found = await read.mutateAsync({ imageBase64: base64 });
      if (mine !== turn.current || (!found.title && found.stops.length === 0)) return;
      const only = found.stops.length === 1 ? 0 : null;
      setStop(only);
      setForm(flyerForm(found, only === null ? undefined : found.stops[only]));
      setProblems({});
    } catch {
      // The screen says so from `read.error`.
    }
  };
  const choose = async () => {
    // A second tap would open a second photo picker.
    if (choosing.current || !(await consent.ask())) return;
    choosing.current = true;
    const { image } = await pickFestivalImage().finally(() => {
      choosing.current = false;
    });
    if (!image) return;
    setPhoto(image);
    await send(image.base64);
  };
  const again = async () => {
    if (photo && (await consent.ask())) await send(photo.base64);
  };
  const restart = () => {
    turn.current++;
    read.reset();
    setForm(null);
    setChecked(null);
    setPhoto(null);
  };
  const set = (field: keyof FlyerForm) => (value: string) => {
    setForm((now) => now && { ...now, [field]: value });
    setProblems(({ [field]: _gone, ...rest }) => rest);
  };
  const submit = () => {
    if (!form) return;
    const result = checkFlyer(form, localIsoDate());
    if ('problems' in result) return setProblems(result.problems);
    create.reset();
    link.reset();
    setPicked(null);
    setPickedShow(null);
    setWatchId(newId());
    setChecked(result.ok);
  };
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/add'));
  const back = () => {
    if (busy) return;
    if (checked) setChecked(null);
    else if (form || photo) restart();
    else leave();
  };

  const wide = width >= SIDE_BY_SIDE;
  const frame = (title: string, intro: string, side: React.ReactNode, body: React.ReactNode) => (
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
          <BackButton testID="flyer-back" onPress={back} />
          <View>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
              {title}
            </Text>
            {intro ? <Text style={[styles.intro, { color: colors.muted }]}>{intro}</Text> : null}
          </View>
          <View style={[styles.cols, wide && styles.colsWide]} testID={`flyer-${phase}`}>
            <View style={[styles.stack, wide && styles.side]}>{side}</View>
            <View
              style={[
                styles.stack,
                wide && [styles.box, { backgroundColor: colors.surface, borderColor: colors.ruleStrong }],
              ]}
            >
              {body}
              {!network.online && phase !== 'scan' ? (
                <Text accessibilityRole="alert" style={[styles.strong, { color: colors.muted }]}>
                  You’re offline. What you entered stays here.
                </Text>
              ) : null}
            </View>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
  const picture = photo ? (
    <Image
      source={{ uri: photo.uri }}
      accessibilityLabel="Your flyer"
      contentFit="contain"
      style={[
        styles.photo,
        { height: wide ? 440 : 230, backgroundColor: colors.surfaceRaised },
        phase === 'reading' && styles.faded,
      ]}
    />
  ) : null;
  const byHand = <Button label={FLYER_WORDS.byHand} variant="secondary" onPress={() => router.replace('/add')} testID="flyer-by-hand" />;

  if (phase === 'reading') {
    return frame(
      FLYER_WORDS.reading,
      '',
      picture,
      <>
        <ImportNote Icon={Eye} title="Nothing saved yet" text={FLYER_WORDS.readingText} />
        <Button label={FLYER_WORDS.cancel} variant="secondary" onPress={restart} testID="flyer-cancel" />
      </>,
    );
  }

  if (phase === 'scan') {
    if (consent.asking) return frame(FLYER_WORDS.scanTitle, '', null, <AiConsentPanel {...consent.panel} />);
    const limit = getDailyLimit(read.error);
    const used = read.error?.data?.planRequired;
    const unread = read.isSuccess && photo;
    const onlyThisPhoto = unread && read.data?.onPass;
    return frame(
      FLYER_WORDS.scanTitle,
      FLYER_WORDS.scanIntro,
      picture ?? (
        <View style={[styles.photo, styles.empty, { backgroundColor: colors.surfaceRaised }]}>
          <ScanLine size={54} color={colors.muted} strokeWidth={1.5} />
        </View>
      ),
      <>
        <View>
          <ImportHeading>{unread ? FLYER_WORDS.unread : FLYER_WORDS.chooseTitle}</ImportHeading>
          <Text style={[styles.intro, { color: colors.muted }]}>
            {onlyThisPhoto ? FLYER_WORDS.passUnreadText : unread ? FLYER_WORDS.unreadText : FLYER_WORDS.chooseText}
          </Text>
        </View>
        {limit ? (
          <DailyLimitNotice limit={limit} hint={FLYER_WORDS.byHandText} />
        ) : used ? (
          <ImportNote Icon={Info} title={FLYER_WORDS.used} text={FLYER_WORDS.usedText} />
        ) : read.error ? (
          <Text accessibilityRole="alert" style={[styles.strong, { color: colors.danger }]}>
            {FLYER_WORDS.failed}
          </Text>
        ) : null}
        {network.online ? (
          <View>
            {photo && (unread || read.error) && !limit && !used ? (
              <PickRow Icon={RefreshCcw} title="Try again" detail="The same photo" onPress={() => void again()} testID="flyer-again" />
            ) : null}
            {onlyThisPhoto ? null : (
              <PickRow Icon={ImageIcon} title={FLYER_WORDS.choose} detail="A poster, flyer or playbill" onPress={() => void choose()} testID="flyer-choose" />
            )}
          </View>
        ) : (
          <OfflineEmptyState title="Reading a flyer needs a connection" subtitle="You can still enter the details by hand." />
        )}
        <Text style={[styles.small, { color: colors.muted }]}>{FLYER_WORDS.aiNote}</Text>
        {byHand}
      </>,
    );
  }

  const flyer = read.data;
  const stops = flyer?.stops ?? [];
  if (phase === 'check' && form) {
    const input = (field: keyof FlyerForm, label: string, more: Partial<FormFieldProps> = {}) => (
      <FormField
        label={label}
        value={form[field]}
        onChangeText={set(field)}
        error={problems[field]}
        accessibilityLabel={label}
        testID={`flyer-${field}`}
        {...more}
      />
    );
    const timed = stops.some((s) => s.time);
    return frame(
      FLYER_WORDS.checkTitle,
      flyerIntro(stops, form),
      <>
        {picture}
        <ImportSource
          Icon={ScanLine}
          title="Flyer scan"
          text={stops.length > 1 ? `${stops.length} stops found` : 'Check it against your photo'}
        />
      </>,
      <>
        {stops.length > 1 ? (
          <View accessibilityRole="radiogroup" accessibilityLabel={FLYER_WORDS.stop} style={styles.choices}>
            {stops.map((option, i) => (
              <ImportChoice
                key={i}
                testID={`flyer-stop-${i}`}
                checked={stop === i}
                label={stopLabel(option)}
                detail={option.venue ?? 'No venue printed'}
                onPick={() => {
                  setStop(i);
                  setProblems({});
                  setForm(moveToStop(form, stop === null ? undefined : stops[stop], option));
                }}
              />
            ))}
          </View>
        ) : null}
        {input('title', 'Show', { maxLength: 200 })}
        <FormField label="Kind" error={problems.kind}>
          {/* Four don't fit side by side on the smallest phones. */}
          <View style={styles.kinds} testID="flyer-kind">
            {(width < 360 ? [KINDS.slice(0, 2), KINDS.slice(2)] : [KINDS]).map((row) => (
              <SegmentedControl<FlyerKind | ''> key={row[0]!.value} options={row} value={form.kind} onChange={set('kind')} />
            ))}
          </View>
          {problems.kind ? <Text style={[styles.small, { color: colors.danger }]}>{problems.kind}</Text> : null}
        </FormField>
        <View style={styles.pair}>
          {input('monthDay', 'Month / day', { flex: 1, placeholder: 'MM/DD', maxLength: 5, keyboardType: 'numbers-and-punctuation' })}
          {input('year', 'Year', { flex: 1, placeholder: 'YYYY', maxLength: 4, keyboardType: 'number-pad' })}
        </View>
        {input('venue', 'Actual venue', { placeholder: 'Confirm the room', maxLength: 200 })}
        {input('city', 'City', { maxLength: 200 })}
        {timed ? input('time', 'Start time', { placeholder: '7:30 PM', maxLength: 20 }) : null}
        {input('link', 'Official link, optional', {
          placeholder: 'Only if you have it',
          maxLength: 500,
          keyboardType: 'url',
          autoCapitalize: 'none',
          autoCorrect: false,
        })}
        <ImportNote
          Icon={Eye}
          title={FLYER_WORDS.watchOnly}
          text={`${FLYER_WORDS.watchOnlyText}${timed ? '' : ' No start time was supplied.'}`}
        />
        <View style={styles.actions}>
          <Button label={FLYER_WORDS.cancel} variant="secondary" onPress={restart} testID="flyer-cancel" />
          <Button label={FLYER_WORDS.review} onPress={submit} disabled={!network.online} testID="flyer-review" style={styles.main} />
        </View>
      </>,
    );
  }
  if (!checked) return frame(FLYER_WORDS.scanTitle, '', null, null);

  const edit = <Button label="Edit" variant="secondary" disabled={busy} onPress={() => setChecked(null)} testID="flyer-edit" />;
  if (!review.data) {
    return frame(
      'Review watch',
      review.error ? FLYER_WORDS.notChecked : FLYER_WORDS.checking,
      <ImportTicketCard {...flyerHeader(checked)} kind={checked.kind} />,
      <View style={styles.actions}>
        {edit}
        {review.error ? <Button label="Try again" disabled={off} onPress={() => void review.refetch()} style={styles.main} /> : null}
      </View>,
    );
  }

  const found = review.data;
  const many = found.step !== 'new' && found.shows.length > 1;
  const show = many ? found.shows.find((s) => s.id === pickedShow) : found.shows[0];
  const copy = flyerCopy(found, show ?? found.shows[0]);
  const listing = found.listings.length === 1 ? found.listings[0] : found.listings.find((l) => l.id === picked);
  const failed = link.error
    ? link.error.data?.code === 'CONFLICT'
      ? FLYER_WORDS.changed
      : FLYER_WORDS.unsure
    : create.error
      ? create.error.data
        ? FLYER_WORDS.saveFailed
        : FLYER_WORDS.unsure
      : null;
  const save = () => create.mutate(flyerWatch(checked, watchId, localIsoDate()));
  const keep = copy.keep ? (
    <Button
      label={copy.keep}
      variant={copy.link ? 'secondary' : 'primary'}
      disabled={busy || !show}
      onPress={() => show && void open(show.id)}
      testID="flyer-keep"
      style={copy.link ? undefined : styles.main}
    />
  ) : null;

  return frame(
    copy.title,
    copy.intro,
    <>
      <ImportTicketCard {...flyerHeader(checked, listing)} kind={checked.kind} />
      {checked.link ? (
        <ImportNote Icon={Link2} title="Your link" text={checked.link} />
      ) : (
        <ImportNote Icon={Info} title={FLYER_WORDS.noLink} text={FLYER_WORDS.noLinkText} />
      )}
    </>,
    <>
      {many ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={FLYER_WORDS.which} style={styles.choices}>
          <ImportHeading>{FLYER_WORDS.which}</ImportHeading>
          {found.shows.map((s) => (
            <ImportChoice
              key={s.id}
              testID={`flyer-show-${s.id}`}
              checked={pickedShow === s.id}
              onPick={() => setPickedShow(s.id)}
              label={s.title}
              detail={[s.venueName, showWhen(s), s.notes].filter(Boolean).join(', ')}
            />
          ))}
        </View>
      ) : null}
      {show && !many && found.step !== 'new' ? (
        <>
          <View>
            <ImportHeading>{found.step === 'run' ? `Saved run, ${show.title}` : show.title}</ImportHeading>
            <Text style={[styles.intro, { color: colors.muted }]}>
              {[show.venueName, show.venueCity, showWhen(show)].filter(Boolean).join(', ')}
            </Text>
          </View>
          {show.notes ? <ImportNote Icon={StickyNote} title={IMPORT_WORDS.note} text={show.notes} /> : null}
          <View style={[styles.rule, { backgroundColor: colors.ruleStrong }]} />
        </>
      ) : null}
      <View>
        <ImportHeading>{copy.lead}</ImportHeading>
        {listing ? (
          <Text style={[styles.intro, { color: colors.muted }]}>
            {[reviewDay(listing.date), reviewTime(listing.time, listing.timeZone), listing.venueName].join(', ')}
          </Text>
        ) : null}
        {!copy.link ? <Text style={[styles.intro, { color: colors.muted }]}>{copy.text}</Text> : null}
      </View>
      {found.listings.length > 1 ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="Which performance?" style={styles.choices}>
          {found.listings.map((l) => (
            <ImportChoice
              key={l.id}
              checked={picked === l.id}
              onPick={() => setPicked(l.id)}
              label={reviewTime(l.time, l.timeZone)}
              detail={l.venueName}
            />
          ))}
        </View>
      ) : null}
      {copy.link ? <ImportNote Icon={MapPin} title={FLYER_WORDS.room} text={copy.text} /> : null}
      <View style={styles.actions}>
        {copy.link ? (
          <>
            {keep}
            <Button
              label={copy.link}
              loading={link.isPending}
              disabled={off || !listing || !show}
              onPress={() => listing && show && link.mutate({ showId: show.id, performanceId: listing.id, link: checked.link })}
              testID="flyer-link-run"
              style={styles.main}
            />
          </>
        ) : copy.keep ? (
          <>
            {copy.add ? (
              <Button label={copy.add} variant="secondary" loading={create.isPending} disabled={off} onPress={save} testID="flyer-save" />
            ) : null}
            {keep}
          </>
        ) : (
          <>
            {edit}
            <Button label={copy.add ?? ''} loading={create.isPending} disabled={off} onPress={save} testID="flyer-save" style={styles.main} />
          </>
        )}
      </View>
      {found.step === 'run' ? (
        <View style={styles.more}>
          {copy.link && copy.add ? (
            <ImportLink Icon={Eye} label={copy.add} disabled={off} onPress={save} testID="flyer-save" />
          ) : (
            <ImportLink
              Icon={RefreshCcw}
              label={review.isFetching ? 'Checking…' : FLYER_WORDS.recheck}
              disabled={off || review.isFetching}
              onPress={() => void review.refetch()}
              testID="flyer-recheck"
            />
          )}
        </View>
      ) : null}
      {failed && !busy ? (
        <Text accessibilityRole="alert" style={[styles.strong, { color: colors.danger }]}>
          {failed}
        </Text>
      ) : null}
    </>,
  );
}

function PickRow({
  Icon,
  title,
  detail,
  onPress,
  testID,
}: {
  Icon: LucideIcon;
  title: string;
  detail: string;
  onPress: () => void;
  testID: string;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}, ${detail}`} testID={testID} style={styles.pick}>
      <View style={styles.grow}>
        <ImportSource Icon={Icon} title={title} text={detail} />
      </View>
      <ChevronRight size={20} color={colors.muted} strokeWidth={2} />
    </Pressable>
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
  photo: { width: '100%', borderRadius: RADII.md },
  faded: { opacity: 0.6 },
  empty: { height: 150, alignItems: 'center', justifyContent: 'center' },
  choices: { gap: 12 },
  kinds: { gap: 8 },
  pair: { flexDirection: 'row', gap: 12 },
  strong: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 21 },
  small: { fontFamily: 'Figtree 400', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 20 },
  rule: { height: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 4 },
  main: { flexGrow: 1 },
  more: { flexDirection: 'row', justifyContent: 'center' },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 },
  grow: { flex: 1, minWidth: 0 },
});
