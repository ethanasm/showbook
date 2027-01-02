/**
 * Email forwarding manage screen: ticket import for people who are not in
 * the Gmail scan. Mobile mirror of the "Forward tickets by email" card on
 * web Preferences (`apps/web/components/preferences/EmailForwarding.tsx`).
 *
 *   1. Off: what it does, the Groq disclosure, "Turn on" (the consent step;
 *      no address exists before it).
 *   2. On: the private address with a share/copy action, how to forward one
 *      email or auto-forward from Gmail, a new-address action and turn off.
 *   3. Gmail's forwarding confirmation, when one arrived: the code and link.
 *   4. Forwarded tickets waiting: the same review list as the Gmail scan
 *      (`GmailImportPicker`), with Import and Dismiss.
 *
 * Mutations go straight to the server, not through the offline outbox
 * (same reasoning as ConnectedAppsSection): an address that is rotated or
 * turned off should change now or visibly fail. The screen is unavailable
 * offline.
 */

import React from 'react';
import { Alert, Linking, Platform, Share, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { EMAIL_IMPORT_BATCH_SIZE, chunk, FORWARD_WORDS, newsLabel, receivedAtLine, UNREAD_WORDS } from '@showbook/shared';
import { Clock3, Inbox, Lock, Mail } from '@/lib/icons';

import { GmailImportPicker } from '../../components/gmail-import/GmailImportPicker';
import { ImportHeading, ImportNote } from '../../components/import/ImportParts';
import { OfflineEmptyState } from '../../components/OfflineEmptyState';
import { Button } from '../../components/design-system';
import {
  SettingsRow,
  SettingsScreen,
  SettingsSection,
  SettingsTextButton,
} from '../../components/settings/SettingsList';
import {
  FORWARD_ONE_STEPS,
  GMAIL_AUTO_FORWARD_STEPS,
  GMAIL_SCAN_ROUTE,
  buildPickerFlow,
  confirmationLine,
  importToast,
  importableIds,
  localDay,
  newsRoute,
  pendingHeading,
  ticketRoute,
  unreadRoute,
  usageLine,
  type SelectionOverrides,
} from '@/lib/email-forwarding';
import { useFeedback } from '@/lib/feedback';
import { enterByHand } from '@/lib/import-by-hand';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';

const POLL_MS = 20_000;

export default function EmailForwardingScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const fromAdd = useLocalSearchParams<{ from?: string }>().from === 'add';
  const network = useNetwork();
  const { showToast } = useFeedback();
  const utils = trpc.useUtils();

  const status = trpc.emailForwarding.status.useQuery(undefined, { enabled: network.online });
  const configured = status.data?.configured === true;
  const address = status.data?.address ?? null;
  const pending = trpc.emailForwarding.pending.useQuery(undefined, {
    enabled: network.online && status.data !== undefined,
    refetchInterval: address ? POLL_MS : false,
  });

  const [overrides, setOverrides] = React.useState<SelectionOverrides>({});
  const [reviewing, setReviewing] = React.useState(false);

  const refresh = React.useCallback(
    () =>
      Promise.all([
        utils.emailForwarding.status.invalidate(),
        utils.emailForwarding.pending.invalidate(),
        utils.emailForwarding.pendingCount.invalidate(),
      ]),
    [utils],
  );
  const onError = (err: { message: string }) => showToast({ kind: 'error', text: err.message });

  const enable = trpc.emailForwarding.enable.useMutation({
    onSuccess: () => void refresh(),
    onError,
  });
  const rotate = trpc.emailForwarding.rotate.useMutation({
    onSuccess: () => {
      showToast({ kind: 'success', text: 'New address ready. The old one no longer works.' });
      void refresh();
    },
    onError,
  });
  const disable = trpc.emailForwarding.disable.useMutation({
    onSuccess: () => {
      showToast({ kind: 'success', text: 'Email forwarding turned off' });
      void refresh();
    },
    onError,
  });
  // A selection larger than one call goes in batches: the batches still to
  // send, and the running totals for the one toast at the end.
  const importQueue = React.useRef<string[][]>([]);
  const importTotals = React.useRef({ imported: 0, failed: 0 });
  const dismissQueue = React.useRef<string[][]>([]);

  const importTickets = trpc.emailForwarding.importTickets.useMutation({
    onSuccess: (result) => {
      importTotals.current.imported += result.imported;
      importTotals.current.failed += result.failed;
      const next = importQueue.current.shift();
      if (next) {
        importTickets.mutate({ ids: next, clientToday: localDay() });
        return;
      }
      const toast = importToast(importTotals.current);
      importTotals.current = { imported: 0, failed: 0 };
      if (toast) showToast(toast);
      setOverrides({});
      setReviewing(false);
      void refresh();
      void utils.shows.invalidate();
    },
    onError: (err) => {
      // Earlier batches may have gone through: show what is left.
      importQueue.current = [];
      importTotals.current = { imported: 0, failed: 0 };
      onError(err);
      void refresh();
      void utils.shows.invalidate();
    },
  });
  const dismiss = trpc.emailForwarding.dismiss.useMutation({
    onSuccess: () => {
      const next = dismissQueue.current.shift();
      if (next) {
        dismiss.mutate({ ids: next });
        return;
      }
      setOverrides({});
      setReviewing(false);
      void refresh();
    },
    onError: (err) => {
      dismissQueue.current = [];
      onError(err);
      void refresh();
    },
  });
  const dismissConfirmation = trpc.emailForwarding.dismissConfirmation.useMutation({
    onSuccess: () => void refresh(),
    onError,
  });

  const tickets = React.useMemo(() => pending.data?.tickets ?? [], [pending.data]);
  const news = pending.data?.updates ?? [];
  const unread = pending.data?.unread ?? [];
  const confirmation = configured ? (pending.data?.confirmation ?? null) : null;
  const flow = React.useMemo(
    () => buildPickerFlow(tickets, overrides, setOverrides),
    [tickets, overrides],
  );
  const selected = [...flow.selected];
  const importable = importableIds(tickets, overrides);
  const busy = importTickets.isPending || dismiss.isPending;
  // On a server that has lost its inbound domain the review list is all
  // that is left of the screen, so it opens straight away.
  const stranded = status.data !== undefined && !configured && tickets.length > 0;
  const picking = network.online && tickets.length > 0 && (reviewing || stranded);

  const importSelected = () => {
    const [first, ...rest] = chunk(importable, EMAIL_IMPORT_BATCH_SIZE);
    if (!first) return;
    importQueue.current = rest;
    importTotals.current = { imported: 0, failed: 0 };
    importTickets.mutate({ ids: first, clientToday: localDay() });
  };
  const dismissSelected = () => {
    const [first, ...rest] = chunk(selected, EMAIL_IMPORT_BATCH_SIZE);
    if (!first) return;
    dismissQueue.current = rest;
    dismiss.mutate({ ids: first });
  };

  const confirmRotate = () => {
    Alert.alert(
      'Replace this address?',
      'The current address stops working right away. Update any Gmail filter that forwards to it.',
      [
        { text: 'Keep it', style: 'cancel' },
        { text: 'Replace', style: 'destructive', onPress: () => rotate.mutate() },
      ],
    );
  };
  const confirmDisable = () => {
    Alert.alert(
      'Turn off email forwarding?',
      'The address is deleted and mail sent to it is dropped. Tickets already here stay.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Turn off', style: 'destructive', onPress: () => disable.mutate() },
      ],
    );
  };

  const renderSteps = (steps: readonly string[]): React.JSX.Element => (
    <View style={styles.steps}>
      {steps.map((step, i) => (
        <View key={step} style={styles.step}>
          <Text style={[styles.stepNumber, { color: colors.muted }]}>{i + 1}.</Text>
          <Text style={[styles.cardText, styles.stepText, { color: colors.muted }]}>{step}</Text>
        </View>
      ))}
    </View>
  );

  const renderBody = (): React.JSX.Element => {
    if (!network.online) {
      return (
        <View style={styles.state}>
          <OfflineEmptyState
            title="Email forwarding needs a connection"
            subtitle="Your address and the tickets waiting for review load when you are back online."
          />
        </View>
      );
    }

    if (status.data && !configured && tickets.length === 0) {
      return (
        <SettingsSection style={styles.first}>
          <View style={styles.cardBody}>
            <Mail size={22} color={colors.ink} strokeWidth={1.8} />
            <Text style={[styles.cardTitle, { color: colors.ink }]}>Not available here</Text>
            <Text style={[styles.cardText, { color: colors.muted }]}>
              This Showbook server has no inbound mail address set up.
            </Text>
          </View>
        </SettingsSection>
      );
    }

    if (picking) {
      return (
        <View style={[styles.picker, { backgroundColor: colors.surface }]}>
          <View style={[styles.pickerHeader, { borderBottomColor: colors.rule }]}>
            <View style={styles.pickerText}>
              <Text style={[styles.pickerTitle, { color: colors.ink }]}>Forwarded tickets</Text>
              <Text style={[styles.pickerSub, { color: colors.muted }]}>
                {tickets.length} found · uncheck what you don&apos;t want
              </Text>
            </View>
            {stranded ? null : (
              <SettingsTextButton
                label="Back"
                onPress={() => setReviewing(false)}
                disabled={busy}
                accessibilityLabel="Back to ticket emails"
              />
            )}
          </View>
          <GmailImportPicker
            flow={{ ...flow, onReview: (ticketId) => router.push(ticketRoute(ticketId)) }}
          />
        </View>
      );
    }

    return (
      <>
        {confirmation ? (
          <SettingsSection style={styles.first} testID="forwarding-confirmation">
            <View style={styles.cardBody}>
              <Text style={[styles.cardTitle, { color: colors.ink }]}>
                Gmail is asking to confirm forwarding
              </Text>
              <Text style={[styles.cardText, { color: colors.muted }]}>
                {confirmationLine(confirmation)}
              </Text>
              {confirmation.code ? (
                <Text selectable style={[styles.code, { color: colors.ink }]}>
                  {confirmation.code}
                </Text>
              ) : null}
              <View style={styles.actions}>
                {confirmation.url ? (
                  <Button
                    label="Open confirmation link"
                    onPress={() => void Linking.openURL(confirmation.url!)}
                    style={styles.grow}
                  />
                ) : null}
                <Button
                  label="Done"
                  variant="secondary"
                  disabled={dismissConfirmation.isPending}
                  onPress={() => dismissConfirmation.mutate({ id: confirmation.id })}
                />
              </View>
            </View>
          </SettingsSection>
        ) : null}

        {unread.length > 0 ? (
          <SettingsSection style={confirmation ? undefined : styles.first}>
            {unread.map((item) => (
              <SettingsRow
                key={item.id}
                icon={Clock3}
                label={UNREAD_WORDS.label}
                detail={receivedAtLine(item.receivedAt)}
                accessory="chevron"
                onPress={() => router.push(unreadRoute(item.id))}
                testID={`forwarding-unread-${item.id}`}
              />
            ))}
          </SettingsSection>
        ) : null}

        {news.length > 0 ? (
          <SettingsSection title="News about your shows" style={confirmation || unread.length > 0 ? undefined : styles.first}>
            {news.map((item) => (
              <SettingsRow
                key={item.id}
                icon={Inbox}
                label={item.production_name ?? item.headliner}
                detail={[newsLabel(item), item.venue_name].filter(Boolean).join(', ')}
                accessory="chevron"
                onPress={() => router.push(newsRoute(item.id))}
                testID={`forwarding-news-${item.id}`}
              />
            ))}
          </SettingsSection>
        ) : null}

        {tickets.length > 0 ? (
          <SettingsSection style={confirmation || news.length + unread.length > 0 ? undefined : styles.first}>
            <SettingsRow
              icon={Inbox}
              label={pendingHeading(tickets.length)}
              detail="Choose which ones to add to your shows"
              accessory="chevron"
              onPress={() => setReviewing(true)}
              testID="forwarding-review"
            />
          </SettingsSection>
        ) : null}

        {address ? (
          <>
            <SettingsSection
              title="Your address"
              caption={`${usageLine(status.data?.receivedToday ?? 0, status.data?.dailyCap ?? 0)}. Keep this address to yourself: anyone who has it can send tickets to your review list.`}
              style={confirmation || news.length + unread.length + tickets.length > 0 ? undefined : styles.first}
            >
              <View style={styles.cardBody}>
                <Text
                  selectable
                  // One line on a phone: iOS and Android shrink the text to
                  // fit. The web bundle cannot, so it wraps there instead.
                  numberOfLines={Platform.OS === 'web' ? undefined : 1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                  style={[
                    styles.address,
                    { color: colors.ink, backgroundColor: colors.surfaceRaised },
                  ]}
                  testID="forwarding-address"
                >
                  {address}
                </Text>
                <Button
                  label="Copy or share address"
                  variant="secondary"
                  fullWidth
                  onPress={() => void Share.share({ message: address })}
                  testID="forwarding-share"
                />
              </View>
            </SettingsSection>

            <SettingsSection title="Forward one email">
              <View style={styles.cardBody}>{renderSteps(FORWARD_ONE_STEPS)}</View>
            </SettingsSection>
            <SettingsSection title="Forward automatically from Gmail">
              <View style={styles.cardBody}>{renderSteps(GMAIL_AUTO_FORWARD_STEPS)}</View>
            </SettingsSection>

            <SettingsSection title="Manage">
              <SettingsRow
                label="New address"
                detail="Replaces this address if it got out"
                accessory={
                  <SettingsTextButton
                    label="Replace"
                    onPress={confirmRotate}
                    disabled={rotate.isPending}
                    accessibilityLabel="Replace forwarding address"
                    testID="forwarding-rotate"
                  />
                }
              />
              <SettingsRow
                label="Turn off"
                detail="Deletes the address"
                accessory={
                  <SettingsTextButton
                    label="Turn off"
                    danger
                    onPress={confirmDisable}
                    disabled={disable.isPending}
                    accessibilityLabel="Turn off email forwarding"
                    testID="forwarding-disable"
                  />
                }
              />
            </SettingsSection>
          </>
        ) : (
          <SettingsSection style={confirmation || news.length + unread.length + tickets.length > 0 ? undefined : styles.first}>
            <View style={styles.cardBody}>
              <ImportHeading>{FORWARD_WORDS.ask}</ImportHeading>
              <Text style={[styles.cardText, { color: colors.muted }]}>{FORWARD_WORDS.askText}</Text>
              <ImportNote Icon={Lock} title={FORWARD_WORDS.separate} text={FORWARD_WORDS.separateText} />
              <Button
                label={FORWARD_WORDS.turnOn}
                size="lg"
                fullWidth
                loading={enable.isPending || status.isLoading}
                onPress={() => enable.mutate()}
                testID="forwarding-enable"
                style={styles.cta}
              />
              {fromAdd ? (
                <Button
                  label={FORWARD_WORDS.byHand}
                  variant="secondary"
                  fullWidth
                  onPress={() => enterByHand(router)}
                  testID="forwarding-by-hand"
                />
              ) : null}
            </View>
          </SettingsSection>
        )}
        <SettingsSection title="Tickets already in your inbox">
          <SettingsRow
            icon={Mail}
            label="Scan Gmail"
            detail="A one-time look for tickets you already have"
            accessory="chevron"
            onPress={() => router.push(GMAIL_SCAN_ROUTE)}
            testID="forwarding-scan-gmail"
          />
        </SettingsSection>
      </>
    );
  };

  const footer = picking ? (
    <View style={styles.footer}>
      <Button
        label="Dismiss"
        variant="secondary"
        disabled={selected.length === 0 || busy}
        onPress={dismissSelected}
        testID="forwarding-dismiss"
      />
      <Button
        label={`Import ${importable.length} show${importable.length === 1 ? '' : 's'}`}
        size="lg"
        loading={importTickets.isPending}
        disabled={importable.length === 0 || busy}
        onPress={importSelected}
        accessibilityLabel="Import selected"
        testID="forwarding-import"
        style={styles.grow}
      />
    </View>
  ) : undefined;

  return (
    <SettingsScreen
      title="Ticket emails"
      subtitle={address ? FORWARD_WORDS.onIntro : FORWARD_WORDS.intro}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/me'))}
      body={picking ? 'fill' : 'scroll'}
      footer={footer}
    >
      {renderBody()}
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  first: { marginTop: 8 },
  state: {
    minHeight: 360,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 12,
  },
  cardBody: { padding: 20, gap: 10 },
  cardTitle: {
    fontFamily: 'Figtree 800',
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
  cardText: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 21,
  },
  address: {
    fontFamily: 'Figtree 600',
    // Small enough that a 45-character address fits one line on a phone.
    fontSize: 13,
    lineHeight: 20,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: RADII.sm,
    overflow: 'hidden',
  },
  code: {
    fontFamily: 'Figtree 800',
    fontSize: 24,
    letterSpacing: 2,
  },
  steps: { gap: 8 },
  step: { flexDirection: 'row', gap: 8 },
  stepNumber: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 21,
    width: 18,
  },
  stepText: { flex: 1 },
  cta: { marginTop: 6 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 4, flexWrap: 'wrap' },
  footer: { flexDirection: 'row', gap: 8 },
  grow: { flexGrow: 1 },
  picker: {
    flex: 1,
    minHeight: 0,
    marginTop: 8,
    marginBottom: 12,
    borderRadius: RADII.lg,
    overflow: 'hidden',
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  pickerText: { flex: 1, minWidth: 0 },
  pickerTitle: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.body.fontSize,
  },
  pickerSub: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    marginTop: 2,
  },
});
