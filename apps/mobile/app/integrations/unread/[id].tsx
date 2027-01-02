/**
 * An email that arrived while the reader was down. Showbook doesn't keep the
 * email itself, so it has to come again; this screen moves on to its review
 * when it does. Web twin: `apps/web/components/import/UnreadEmailPage.tsx`.
 */

import React from 'react';
import { ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IMPORT_WORDS, PASS_EMAILS, passEmailsLine, receivedAtLine, UNREAD_WORDS, unreadDone } from '@showbook/shared';

import { OfflineEmptyState } from '../../../components/OfflineEmptyState';
import { Button } from '../../../components/design-system';
import { ImportHeading, ImportLink, ImportNote, ImportSource } from '../../../components/import/ImportParts';
import { BackButton } from '../../../components/settings/SettingsList';
import { FORWARDING_ROUTE, newsRoute, ticketRoute } from '@/lib/email-forwarding';
import { Clock3, Copy, Pencil, ShieldCheck, Ticket } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

/** The mail server may send it again at any moment. */
const POLL_MS = 20_000;
const SIDE_BY_SIDE = 740;

export default function UnreadEmailScreen(): React.JSX.Element {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme().tokens;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { online } = useNetwork();
  const utils = trpc.useUtils();
  const [width, setWidth] = React.useState(0);
  const [said, setSaid] = React.useState('');

  const query = trpc.emailForwarding.unread.useQuery(
    { id },
    { retry: false, enabled: online, refetchInterval: (now) => (now.state.data?.state === 'waiting' ? POLL_MS : false) },
  );
  const plan = trpc.pass.status.useQuery(undefined, { enabled: online });
  const leave = () => (router.canGoBack() ? router.back() : router.replace(FORWARDING_ROUTE));
  const dismiss = trpc.emailForwarding.dismiss.useMutation({
    onSuccess: () => {
      void utils.emailForwarding.invalidate();
      leave();
    },
    onError: () => setSaid('That didn’t work. Try again.'),
  });
  const state = query.data?.state;
  React.useEffect(() => {
    if (state === 'ticket') router.replace(ticketRoute(id));
    if (state === 'news') router.replace(newsRoute(id));
  }, [state, id, router]);

  const frame = (title: string, intro: string, body: React.ReactNode) => (
    <View
      style={[styles.root, { backgroundColor: colors.bg, paddingTop: insets.top }]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 40 + insets.bottom }]}>
        <View style={styles.column} testID="content-column">
          <BackButton testID="unread-back" onPress={leave} />
          <View>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>
              {title}
            </Text>
            {intro ? <Text style={[styles.text, styles.intro, { color: colors.muted }]}>{intro}</Text> : null}
          </View>
          {body}
        </View>
      </ScrollView>
    </View>
  );

  if (!query.data && !online) {
    return frame(
      UNREAD_WORDS.title,
      '',
      <OfflineEmptyState
        title="This needs a connection"
        subtitle="The email is still waiting. It loads when you are back online."
      />,
    );
  }
  if (query.isPending || state === 'ticket' || state === 'news') return frame(UNREAD_WORDS.title, 'Opening your email…', null);
  if (!query.data || state !== 'waiting') {
    const broken = query.error !== null && query.error.data?.code !== 'NOT_FOUND';
    const words = broken
      ? { title: 'We couldn’t open this email', intro: 'It is still waiting, and your shows are unchanged.' }
      : unreadDone(state);
    return frame(
      words.title,
      words.intro,
      <View style={styles.actions}>
        <Button label="Ticket emails" variant="secondary" onPress={() => router.replace(FORWARDING_ROUTE)} />
        {broken ? (
          <Button label="Try again" onPress={() => void query.refetch()} style={styles.main} />
        ) : (
          <Button label={UNREAD_WORDS.byHand} onPress={() => router.replace('/add')} style={styles.main} />
        )}
      </View>,
    );
  }

  const { address, receivedAt } = query.data;
  const pass = plan.data?.pass ? plan.data : null;
  const wide = width >= SIDE_BY_SIDE;
  const check = async () => {
    setSaid('');
    const { data, error } = await query.refetch();
    if (error) setSaid('We couldn’t check. Try again.');
    else if (data?.state === 'waiting') setSaid(UNREAD_WORDS.still);
  };

  return frame(
    UNREAD_WORDS.title,
    UNREAD_WORDS.intro,
    <View style={[styles.cols, wide && styles.colsWide]} testID="unread-email">
      <View style={[styles.stack, wide && styles.side]}>
        <ImportSource Icon={Clock3} title={IMPORT_WORDS.source} text={receivedAtLine(receivedAt)} />
        {pass ? (
          <ImportNote
            Icon={Ticket}
            tone="check"
            title="Your free show pass"
            text={passEmailsLine(pass.passEmails, PASS_EMAILS)}
          />
        ) : null}
      </View>
      <View
        style={[
          styles.stack,
          wide && [styles.box, { backgroundColor: colors.surface, borderColor: colors.ruleStrong }],
        ]}
      >
        <View>
          <ImportHeading>{UNREAD_WORDS.again}</ImportHeading>
          <Text style={[styles.text, styles.intro, { color: colors.muted }]}>{UNREAD_WORDS.againText}</Text>
        </View>
        {address ? (
          <View style={[styles.address, { backgroundColor: colors.surfaceRaised }]}>
            <Text selectable style={[styles.strong, { color: colors.ink }]} testID="unread-address">
              {address}
            </Text>
            <ImportLink
              Icon={Copy}
              label="Copy or share"
              onPress={() => void Share.share({ message: address }).catch(() => undefined)}
              testID="unread-share"
            />
          </View>
        ) : null}
        <ImportNote Icon={ShieldCheck} tone="ok" title={UNREAD_WORDS.unchanged} text={UNREAD_WORDS.unchangedText} />
        <View style={styles.actions}>
          <Button
            label={UNREAD_WORDS.drop}
            variant="secondary"
            disabled={!online || dismiss.isPending}
            onPress={() => dismiss.mutate({ ids: [id] })}
            testID="unread-dismiss"
          />
          <Button
            label={UNREAD_WORDS.check}
            loading={query.isFetching}
            disabled={!online || dismiss.isPending}
            onPress={() => void check()}
            style={styles.main}
            testID="unread-check"
          />
        </View>
        {said || !online ? (
          <Text accessibilityLiveRegion="polite" style={[styles.text, { color: colors.muted }]}>
            {online ? said : 'You’re offline. The email is still waiting.'}
          </Text>
        ) : null}
        <ImportLink Icon={Pencil} label={UNREAD_WORDS.byHand} onPress={() => router.push('/add')} testID="unread-by-hand" />
      </View>
    </View>,
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 8 },
  column: { width: '100%', maxWidth: 1080, alignSelf: 'center', gap: 16 },
  title: { fontFamily: 'Figtree 800', fontSize: 31, lineHeight: 35, letterSpacing: -1.1 },
  text: { fontFamily: 'Figtree 400', fontSize: 16, lineHeight: 23 },
  intro: { marginTop: 6 },
  cols: { gap: 18 },
  colsWide: { flexDirection: 'row', alignItems: 'flex-start', gap: 32 },
  stack: { gap: 16 },
  side: { flex: 0.91, minWidth: 0 },
  box: { flex: 1.09, minWidth: 0, padding: 24, borderWidth: 1, borderRadius: RADII.md },
  strong: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 21 },
  address: { paddingHorizontal: 16, paddingVertical: 12, borderRadius: RADII.sm, gap: 4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 4 },
  main: { flexGrow: 1 },
});
