/**
 * News from a forwarded email: a presale and its code, a venue's message, or
 * a change of plans. Nothing goes on the show before the button says so. Web
 * twin: `apps/web/components/import/NewsReviewPage.tsx`.
 *
 * Like the ticket review, it saves straight to the server and not through the
 * offline outbox: which show the news fits is decided there.
 */

import React from 'react';
import { KeyboardAvoidingView, Linking, Platform, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  doorsCopy,
  doorsPicked,
  doorsToChoose,
  IMPORT_WORDS,
  NEWS_WORDS,
  newsCopy,
  newsDetails,
  newsHeader,
  newsLabel,
  newsLink,
  newsShowLabel,
  reviewTime,
  savedEntrance,
} from '@showbook/shared';

import { FormField } from '../../../components/FormField';
import { OfflineEmptyState } from '../../../components/OfflineEmptyState';
import { Button } from '../../../components/design-system';
import {
  ImportChoice,
  ImportHeading,
  ImportLink,
  ImportNote,
  ImportRows,
  ImportSource,
  ImportTicketCard,
} from '../../../components/import/ImportParts';
import { BackButton } from '../../../components/settings/SettingsList';
import { invalidateAllShowsLists } from '@/lib/cache';
import { FORWARDING_ROUTE } from '@/lib/email-forwarding';
import { ArrowUpRight, Copy, Eye, EyeOff, Lock, Mail, StickyNote } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

/** Wide enough for the ticket beside what the email says. */
const SIDE_BY_SIDE = 740;

export default function NewsReviewScreen(): React.JSX.Element {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme().tokens;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const network = useNetwork();
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();

  const [width, setWidth] = React.useState(0);
  const [showId, setShowId] = React.useState<string | undefined>();
  const [picked, setPicked] = React.useState<string | null>(null);
  const [doors, setDoors] = React.useState<'fresh' | 'kept' | 'own' | null>(null);
  const [ownDoors, setOwnDoors] = React.useState('');
  const [entrance, setEntrance] = React.useState<string | null>(null);
  const [tried, setTried] = React.useState(false);

  const query = trpc.emailForwarding.news.useQuery(
    { id, showId },
    { placeholderData: (before) => before, retry: false, enabled: network.online },
  );
  const review = query.data?.open ? query.data : null;

  const scroller = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  const step = review?.step;
  React.useEffect(() => {
    scroller.current?.scrollTo({ y: 0, animated: false });
  }, [step]);

  const refresh = () => {
    // A change of plans gives the show another day, and a venue's email its
    // doors, wherever it is listed. The answer can get lost after it was saved.
    if (review?.show && (review.applies || review.update.kind === 'info')) {
      void utils.shows.detail.invalidate({ showId: review.show.id });
      void utils.schedule.invalidate();
      invalidateAllShowsLists(queryClient, utils);
    }
    return utils.emailForwarding.invalidate();
  };
  // Back from adding or editing the show, this page may be out of date.
  const left = React.useRef(false);
  const lookAgain = React.useRef(refresh);
  lookAgain.current = refresh;
  useFocusEffect(
    React.useCallback(() => {
      if (left.current) void lookAgain.current();
      return () => {
        left.current = true;
      };
    }, []),
  );

  const leave = () => (router.canGoBack() ? router.back() : router.replace(FORWARDING_ROUTE));
  const done = () => {
    void refresh();
    if (review?.show) router.replace(`/show/${review.show.id}`);
    else leave();
  };
  const save = trpc.emailForwarding.saveNews.useMutation({ onSuccess: done, onError: () => void refresh() });
  const drop = trpc.emailForwarding.dropNews.useMutation({ onSuccess: done, onError: () => void refresh() });
  const busy = save.isPending || drop.isPending || query.isPlaceholderData || !network.online;
  const skip = () => drop.mutate({ id });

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
          <BackButton testID="news-back" onPress={() => (showId ? setShowId(undefined) : leave())} />
          <View>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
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
        'Email about a show',
        '',
        <OfflineEmptyState
          title="This needs a connection"
          subtitle="The email loads when you are back online."
        />,
      );
    }
    if (query.isPending) return frame('Email about a show', 'Opening your email…', null);
    const broken = query.error !== null && query.error.data?.code !== 'NOT_FOUND';
    return frame(
      broken ? 'We couldn’t open this email' : 'This email was already taken care of',
      broken ? 'It is still waiting, and your shows are unchanged.' : 'It isn’t waiting any more.',
      <View style={styles.actions}>
        <Button label="Ticket emails" variant="secondary" onPress={() => router.replace(FORWARDING_ROUTE)} />
        {broken ? <Button label="Try again" onPress={() => void query.refetch()} style={styles.main} /> : null}
      </View>,
    );
  }

  const { update, show } = review;
  const copy = newsCopy(review);
  const choice = step === 'save' ? doorsToChoose(review) : null;
  const settled = choice ? doorsPicked(doors, choice, ownDoors) : undefined;
  const words = choice && doorsCopy(choice, show);
  // The entrance can be corrected where the plan is being changed.
  const entry = update.kind === 'info' && copy.save === 'Update plan';
  const door = entrance ?? (update.kind === 'info' ? update.entrance : null) ?? review.current.entrance ?? '';
  const link = newsLink(update);
  const rows = newsDetails(
    entry ? { ...review, update: { ...update, doors: choice ? null : update.doors, entrance: null } } : review,
  );
  const problem =
    save.error?.data?.code === 'CONFLICT' ? NEWS_WORDS.gone : save.error || drop.error ? NEWS_WORDS.lost : null;
  const wide = width >= SIDE_BY_SIDE;
  const submit = () => {
    setTried(true);
    if (!show || (choice && !settled)) return;
    save.mutate({ id, showId: show.id, ...(choice && { doors: settled }), ...(entry && { entrance: door }) });
  };

  const actions = () => {
    const secondary = (label: string) => (
      <Button label={label} variant="secondary" disabled={busy} onPress={skip} testID="news-skip" />
    );
    if (step === 'which') {
      return (
        <>
          {secondary('Skip')}
          <Button
            label="Continue"
            testID="news-continue"
            disabled={!picked || busy}
            onPress={() => picked && setShowId(picked)}
            style={styles.main}
          />
        </>
      );
    }
    if (step === 'none') {
      return (
        <>
          {secondary('Skip')}
          <Button label="Add the show" onPress={() => router.push('/add')} style={styles.main} />
        </>
      );
    }
    if (copy.save) {
      return (
        <>
          {secondary('Skip')}
          <Button
            label={copy.save}
            testID="news-save"
            loading={save.isPending}
            disabled={busy || (choice !== null && !doors)}
            onPress={submit}
            style={styles.main}
          />
        </>
      );
    }
    if (update.kind === 'change' && step === 'save' && show) {
      return (
        <>
          {secondary('Done')}
          <Button label="Edit my show" onPress={() => router.push(`/show/${show.id}/edit`)} style={styles.main} />
        </>
      );
    }
    if (review.saved && step === 'save' && show) {
      return (
        <>
          {secondary('Remove')}
          <Button label="View show" onPress={() => router.replace(`/show/${show.id}`)} style={styles.main} />
        </>
      );
    }
    return <Button label="Done" testID="news-skip" disabled={busy} onPress={skip} style={styles.main} />;
  };

  return frame(
    copy.title,
    copy.intro,
    <View style={[styles.cols, wide && styles.colsWide]} testID={`news-step-${review.step}`}>
      <View style={[styles.stack, wide && styles.side]}>
        <ImportTicketCard {...newsHeader(review)} kind={show?.kind ?? null} />
        {update.kind === 'sale' && update.hasCode ? (
          <ImportSource Icon={Lock} title={NEWS_WORDS.private} text={NEWS_WORDS.privateText} />
        ) : (
          <ImportSource
            Icon={Mail}
            title={IMPORT_WORDS.source}
            text={`${update.from ? `From ${update.from}, received` : 'Received'} ${new Date(
              review.receivedAt,
            ).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`}
          />
        )}
        {show?.notes ? <ImportNote Icon={StickyNote} title={IMPORT_WORDS.note} text={show.notes} /> : null}
      </View>
      <View
        style={[
          styles.stack,
          wide && [styles.box, { backgroundColor: colors.surface, borderColor: colors.ruleStrong }],
        ]}
      >
        {step === 'which' ? (
          <View accessibilityRole="radiogroup" style={styles.choices}>
            {review.choices.map((option) => (
              <ImportChoice
                key={option.id}
                checked={picked === option.id}
                onPick={() => setPicked(option.id)}
                {...newsShowLabel(option)}
              />
            ))}
          </View>
        ) : (
          <>
            <View>
              <ImportHeading>
                {words?.title ?? (update.kind === 'sale' ? (update.program ?? newsLabel(update)) : 'From the email')}
              </ImportHeading>
              {words ? <Text style={[styles.intro, { color: colors.muted }]}>{words.text}</Text> : null}
            </View>
            {rows.length > 0 ? <ImportRows rows={rows} /> : null}
            {choice ? (
              <View accessibilityRole="radiogroup" style={styles.choices}>
                <ImportChoice
                  checked={doors === 'fresh'}
                  onPick={() => setDoors('fresh')}
                  label={reviewTime(choice.fresh, show?.timeZone ?? null)}
                  detail="New time from the email"
                  testID="news-doors-fresh"
                />
                <ImportChoice
                  checked={doors === 'kept'}
                  onPick={() => setDoors('kept')}
                  label={reviewTime(choice.kept, show?.timeZone ?? null)}
                  detail="Keep your saved time"
                  testID="news-doors-kept"
                />
                <ImportChoice
                  checked={doors === 'own'}
                  onPick={() => setDoors('own')}
                  label="Enter a correction"
                  detail="Use your own doors time"
                  testID="news-doors-own"
                />
              </View>
            ) : null}
            {choice && doors === 'own' ? (
              <FormField
                label={NEWS_WORDS.ownDoors}
                value={ownDoors}
                onChangeText={setOwnDoors}
                placeholder="6:15 PM"
                error={tried && !settled ? NEWS_WORDS.badDoors : undefined}
                testID="news-own-doors"
              />
            ) : null}
            {entry ? (
              <FormField
                label={NEWS_WORDS.entrance}
                value={door}
                onChangeText={setEntrance}
                maxLength={100}
                testID="news-entrance"
              />
            ) : null}
            {entry && savedEntrance(review) ? (
              <Text style={[styles.line, { color: colors.muted }]}>{savedEntrance(review)}</Text>
            ) : null}
            {update.kind === 'info'
              ? update.instructions.map((line) => (
                  <Text key={line} style={[styles.line, { color: colors.ink }]}>
                    {line}
                  </Text>
                ))
              : null}
            {link ? (
              <ImportLink Icon={ArrowUpRight} label={link} onPress={() => void Linking.openURL(update.link!)} testID="news-link" />
            ) : null}
            {update.kind === 'sale' && update.hasCode && step !== 'ended' && step !== 'bought' ? (
              <PresaleCode id={id} online={network.online} />
            ) : null}
          </>
        )}
        <View style={styles.actions}>{actions()}</View>
        {!network.online ? (
          <Text accessibilityRole="alert" style={[styles.strong, { color: colors.muted }]}>
            You’re offline. The email is still waiting.
          </Text>
        ) : problem && !busy ? (
          <Text accessibilityRole="alert" style={[styles.strong, { color: colors.danger }]}>
            {problem}
          </Text>
        ) : null}
      </View>
    </View>,
  );
}

/** The code is only fetched when it is asked for, and forgotten when the page is left. */
function PresaleCode({ id, online }: { id: string; online: boolean }): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const [code, setCode] = React.useState<string | null>(null);
  const [said, setSaid] = React.useState('');
  const reveal = trpc.emailForwarding.revealCode.useMutation({ gcTime: 0 });
  const off = reveal.isPending || (!online && !code);
  const toggle = async () => {
    setSaid('');
    if (code) return setCode(null);
    try {
      const { code: value } = await reveal.mutateAsync({ id });
      setCode(value);
      setSaid(value ? NEWS_WORDS.codeShown : 'This code is gone. The sale is over.');
    } catch {
      setSaid('The code didn’t load. Try again.');
    }
  };
  return (
    <View>
      <View style={[styles.code, { backgroundColor: colors.surfaceRaised }]}>
        <Text
          selectable={code !== null}
          accessibilityLabel={code ? `Presale code ${code}` : 'Presale code, hidden'}
          style={[styles.codeText, { color: colors.ink }]}
          testID="news-code"
        >
          {code ?? NEWS_WORDS.hidden}
        </Text>
        <ImportLink
          Icon={code ? EyeOff : Eye}
          label={code ? NEWS_WORDS.hide : NEWS_WORDS.reveal}
          disabled={off}
          onPress={() => void toggle()}
          testID="news-reveal"
        />
        {code ? (
          <ImportLink
            Icon={Copy}
            label="Copy or share"
            onPress={() => void Share.share({ message: code }).catch(() => undefined)}
            testID="news-copy"
          />
        ) : null}
      </View>
      {said ? (
        <Text accessibilityLiveRegion="polite" style={[styles.line, { color: colors.muted }]}>
          {said}
        </Text>
      ) : null}
    </View>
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
  choices: { gap: 12 },
  strong: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 21 },
  line: { fontFamily: 'Figtree 400', fontSize: 15, lineHeight: 22 },
  code: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 18,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: RADII.sm,
  },
  codeText: { flexGrow: 1, flexShrink: 1, fontFamily: 'Figtree 700', fontSize: 18, lineHeight: 26 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 4 },
  main: { flexGrow: 1 },
});
