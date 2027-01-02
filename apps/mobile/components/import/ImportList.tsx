/**
 * "Import tickets", over the Add form, which stays as it was underneath. A
 * Ticketmaster link fills that form; the other sources have a screen of their
 * own. Web twin: `apps/web/components/import/ImportList.tsx`, which also takes
 * a PDF: picking a file needs a native module the app doesn't have.
 */

import React from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { IMPORT_LIST, linkProblem, passAllowance } from '@showbook/shared';

import { DailyLimitNotice } from '../DailyLimitNotice';
import { FormField } from '../FormField';
import { OfflineEmptyState } from '../OfflineEmptyState';
import { Button } from '../design-system';
import { ImportHeading, ImportNote, PickRow } from './ImportParts';
import { TicketFrame } from './TicketReview';
import type { TmChatMatch } from '@/lib/chat-tm-match';
import { getDailyLimit } from '@/lib/daily-limit';
import { Image as ImageIcon, Link2, Mail, Pencil, ScanLine, ShieldCheck, Ticket, Wallet } from '@/lib/icons';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

/** Wide enough for the draft beside the list. */
const SIDE_BY_SIDE = 740;

export function ImportList({
  draft,
  onClose,
  onWallet,
  onEvent,
}: {
  /** What is typed so far, as a ticket. */
  draft: React.ReactNode;
  onClose: () => void;
  onWallet: () => void;
  onEvent: (event: TmChatMatch) => void;
}): React.JSX.Element {
  const { colors } = useTheme().tokens;
  const router = useRouter();
  const { online } = useNetwork();
  const [width, setWidth] = React.useState(0);
  const [linkOpen, setLinkOpen] = React.useState(false);
  const [url, setUrl] = React.useState('');
  const allowance = passAllowance(trpc.pass.status.useQuery(undefined, { enabled: online }).data);
  const event = trpc.enrichment.fetchTMEventByUrl.useMutation({
    meta: { dailyLimitToast: false },
  });
  // Given here, it isn't called once the list is closed: by then the form may say something else.
  const fill = () => event.mutate({ url: url.trim() }, { onSuccess: onEvent });
  const limit = getDailyLimit(event.error);
  const wide = width >= SIDE_BY_SIDE;
  return (
    <TicketFrame title={IMPORT_LIST.title} intro={IMPORT_LIST.intro} onBack={onClose} onWidth={setWidth}>
      <View style={wide ? styles.colsWide : styles.stack} testID="import-list">
        {wide || allowance ? (
          <View style={[styles.stack, wide && styles.side]}>
            {wide ? draft : null}
            {allowance ? <ImportNote Icon={Ticket} tone="check" title={allowance.title} text={allowance.text} /> : null}
            {wide ? <ImportNote Icon={ShieldCheck} title={IMPORT_LIST.draft} text={IMPORT_LIST.draftText} /> : null}
          </View>
        ) : null}
        <View style={[styles.stack, wide && [styles.box, { backgroundColor: colors.surface, borderColor: colors.ruleStrong }]]}>
          <ImportHeading>{IMPORT_LIST.from}</ImportHeading>
          {online ? null : (
            <OfflineEmptyState title="Importing needs a connection" subtitle="You can still enter the details by hand." />
          )}
          <View>
            {online ? (
              <PickRow {...IMPORT_LIST.email} Icon={Mail} tone="gold" onPress={() => router.push('/integrations/email?from=add')} testID="add-email-import" />
            ) : null}
            {Platform.OS === 'ios' ? (
              <PickRow {...IMPORT_LIST.wallet} detail="Share a pass from Wallet" Icon={Wallet} tone="green" onPress={onWallet} testID="add-wallet-import" />
            ) : null}
            {online ? (
              <>
                <PickRow {...IMPORT_LIST.flyer} Icon={ScanLine} tone="blue" onPress={() => router.push('/add/flyer')} testID="add-flyer" />
                <PickRow {...IMPORT_LIST.poster} Icon={ImageIcon} onPress={() => router.push('/add/festival-poster')} testID="add-festival-poster" />
                <PickRow {...IMPORT_LIST.link} expanded={linkOpen} Icon={Link2} onPress={() => setLinkOpen((open) => !open)} testID="add-link-import" />
              </>
            ) : null}
          </View>
          {linkOpen && online ? (
            <View style={styles.link}>
              <FormField
                label={IMPORT_LIST.link.title}
                value={url}
                onChangeText={setUrl}
                placeholder="https://www.ticketmaster.com/…"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                testID="import-link"
              />
              <Button
                label="Fill in"
                fullWidth
                disabled={!url.trim()}
                loading={event.isPending}
                onPress={() => fill()}
                testID="import-link-fill"
              />
              {limit ? (
                <DailyLimitNotice limit={limit} hint="You can still enter the details by hand." />
              ) : event.error ? (
                <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>
                  {linkProblem(event.error)}
                </Text>
              ) : null}
            </View>
          ) : null}
          <View style={[styles.rule, { backgroundColor: colors.ruleStrong }]} />
          <Button
            label={IMPORT_LIST.byHand}
            variant="secondary"
            fullWidth
            leftIcon={<Pencil size={18} color={colors.ink} strokeWidth={2} />}
            onPress={onClose}
            testID="import-by-hand"
          />
        </View>
      </View>
    </TicketFrame>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 16 },
  colsWide: { flexDirection: 'row', alignItems: 'flex-start', gap: 32 },
  side: { flex: 0.91, minWidth: 0 },
  box: { flex: 1.09, minWidth: 0, padding: 24, borderWidth: 1, borderRadius: RADII.md },
  link: { gap: 12 },
  error: { fontFamily: 'Figtree 700', fontSize: TYPE_RAMP.body.fontSize, lineHeight: 21 },
  rule: { height: 1 },
});
