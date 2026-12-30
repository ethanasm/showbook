/**
 * Gmail integration manage screen — mobile mirror of the web Gmail import
 * modal. Datebook layout (plan Task 4.7, mockup `C-Mobile-Gmail`).
 *
 * Flow:
 *   1. Disclaimer + Continue → OAuth via `useGmailConnection`
 *   2. First-scan Groq disclosure (one-time, gated by
 *      `preferences.acceptedGmailScanAt`, `GmailConsentSheet`)
 *   3. Scan stream with progress → results list (`GmailImportPicker`,
 *      restyled by Task 4.6) with a pinned "Import N shows" bar
 *   4. Done summary: Scan again / View logbook
 *
 * The mockup's "Scanned 212 emails" banner and prices are not data the
 * scan returns; the screen shows the real counts it has.
 */

import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Mail, RefreshCw } from '@/lib/icons';

import { ExternalSourceDisclaimer } from '../../components/ExternalSourceDisclaimer';
import { GmailConsentSheet } from '../../components/GmailConsentSheet';
import { GmailImportPicker } from '../../components/gmail-import/GmailImportPicker';
import { OfflineEmptyState } from '../../components/OfflineEmptyState';
import { Button } from '../../components/design-system';
import {
  SettingsScreen,
  SettingsSection,
  SettingsTextButton,
} from '../../components/settings/SettingsList';
import { useAuth } from '@/lib/auth';
import { useFeedback } from '@/lib/feedback';
import { useGmailConnection } from '@/lib/gmail-connection';
import { useGmailImport } from '@/lib/gmail-import/useGmailImport';
import { DailyLimitNotice } from '@/components/DailyLimitNotice';
import { useNetwork } from '@/lib/network';
import { useTheme } from '@/lib/theme';
import { RADII, TYPE_RAMP } from '@/lib/theme-utils';
import { trpc } from '@/lib/trpc';
import { GMAIL_WARNING } from '@showbook/shared';

export default function GmailIntegrationScreen(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const network = useNetwork();
  const { showToast } = useFeedback();
  const utils = trpc.useUtils();

  const prefsQuery = trpc.preferences.get.useQuery(undefined, {
    staleTime: 60_000,
  });
  const acceptGmailScan = trpc.preferences.acceptGmailScan.useMutation();

  const importFlow = useGmailImport({
    onImported: (summary) => {
      if (summary.added > 0) {
        showToast({
          kind: summary.failed > 0 ? 'info' : 'success',
          text:
            summary.failed > 0
              ? `Imported ${summary.added} · ${summary.failed} failed`
              : `Imported ${summary.added} show${summary.added === 1 ? '' : 's'}`,
        });
      } else if (summary.failed > 0) {
        showToast({
          kind: 'error',
          text: `Couldn't add ${summary.failed} show${summary.failed === 1 ? '' : 's'}`,
        });
      }
    },
  });

  const gmailConn = useGmailConnection();
  const { token: bearerToken } = useAuth();
  const [pendingToken, setPendingToken] = React.useState<string | null>(null);
  const [consentOpen, setConsentOpen] = React.useState(false);

  const hasAcceptedGroq = Boolean(
    prefsQuery.data?.preferences?.acceptedGmailScanAt,
  );

  const handleConnect = React.useCallback(async () => {
    const token = await gmailConn.connect(bearerToken);
    if (!token) return;
    if (hasAcceptedGroq) {
      void importFlow.runScan(token);
    } else {
      setPendingToken(token);
      setConsentOpen(true);
    }
  }, [bearerToken, gmailConn, hasAcceptedGroq, importFlow]);

  const handleAcceptConsent = React.useCallback(async () => {
    try {
      await acceptGmailScan.mutateAsync();
      await utils.preferences.get.invalidate();
      setConsentOpen(false);
      const token = pendingToken;
      setPendingToken(null);
      if (token) void importFlow.runScan(token);
    } catch {
      // Mutation surfaces its own error via the global haptic+toast
      // wrapper; keep the sheet open so the user can retry without
      // dropping the held token.
    }
  }, [acceptGmailScan, utils.preferences, pendingToken, importFlow]);

  const handleCancelConsent = React.useCallback(() => {
    setConsentOpen(false);
    setPendingToken(null);
  }, []);

  const picking = importFlow.phase === 'picking' || importFlow.phase === 'importing';
  const importing = importFlow.phase === 'importing';

  const renderBody = (): React.JSX.Element => {
    if (!network.online) {
      return (
        <View style={styles.state}>
          <OfflineEmptyState
            title="Connect Gmail when online"
            subtitle="The Gmail OAuth handshake and the scan stream both need a live connection."
          />
        </View>
      );
    }

    if (importFlow.phase === 'scanning') {
      const progress = importFlow.progress;
      return (
        <View style={styles.state}>
          <ActivityIndicator color={colors.ink} />
          <Text style={[styles.scanningLabel, { color: colors.ink }]}>
            {progress?.phase === 'processing'
              ? `Processing ${progress.processed} of ${progress.total}`
              : 'Searching Gmail for ticket emails…'}
          </Text>
          <Text style={[styles.cardText, styles.center, { color: colors.muted }]}>
            {progress?.found
              ? `${progress.found} ticket${progress.found === 1 ? '' : 's'} found so far`
              : 'This can take a minute on a big inbox.'}
          </Text>
          {progress && progress.phase === 'processing' && progress.total > 0 ? (
            <View style={[styles.progressTrack, { backgroundColor: colors.surfaceRaised }]}>
              <View
                style={[
                  styles.progressBar,
                  {
                    backgroundColor: colors.accent,
                    width: `${Math.round((progress.processed / progress.total) * 100)}%`,
                  },
                ]}
              />
            </View>
          ) : null}
        </View>
      );
    }

    if (picking) {
      return (
        <View style={[styles.picker, { backgroundColor: colors.surface }]}>
          <View style={[styles.pickerHeader, { borderBottomColor: colors.rule }]}>
            <View style={styles.pickerText}>
              <Text style={[styles.pickerTitle, { color: colors.ink }]}>Found in your inbox</Text>
              <Text style={[styles.pickerSub, { color: colors.muted }]}>
                {importFlow.counts.total} found · uncheck what you don&apos;t want
              </Text>
            </View>
            <SettingsTextButton
              label="Cancel"
              onPress={importFlow.reset}
              disabled={importing}
              accessibilityLabel="Cancel import"
            />
          </View>
          <GmailImportPicker flow={importFlow} />
        </View>
      );
    }

    if (importFlow.phase === 'done') {
      const added = importFlow.importedSummary?.added ?? 0;
      return (
        <SettingsSection style={styles.first}>
          <View style={styles.cardBody}>
            <Mail size={22} color={added > 0 ? colors.positive : colors.ink} strokeWidth={1.8} />
            <Text style={[styles.cardTitle, { color: colors.ink }]}>
              {added > 0 ? 'Imported successfully' : 'Nothing imported'}
            </Text>
            <Text style={[styles.cardText, { color: colors.muted }]}>
              {added > 0
                ? `Added ${added} show${added === 1 ? '' : 's'} to your logbook.`
                : 'You can scan again any time. Gmail access is read-only.'}
            </Text>
            <View style={styles.actions}>
              <Button
                label="Scan again"
                variant="secondary"
                leftIcon={<RefreshCw size={16} color={colors.ink} strokeWidth={2} />}
                onPress={importFlow.reset}
              />
              <Button
                label="View logbook"
                onPress={() => router.replace('/(tabs)/shows')}
                style={styles.grow}
              />
            </View>
          </View>
        </SettingsSection>
      );
    }

    // idle
    return (
      <SettingsSection style={styles.first}>
        <View style={styles.cardBody}>
          <Mail size={22} color={colors.ink} strokeWidth={1.8} />
          <Text style={[styles.cardTitle, { color: colors.ink }]}>Import past shows from Gmail</Text>
          <Text style={[styles.cardText, { color: colors.muted }]}>
            Showbook scans your inbox for ticket confirmations and pre-fills your logbook. You
            pick which ones to import. Nothing is saved until you tap.
          </Text>
          <View
            style={[styles.warning, { backgroundColor: colors.surfaceRaised }]}
            testID="gmail-warning"
          >
            <Text style={[styles.warningTitle, { color: colors.ink }]}>{GMAIL_WARNING.title}</Text>
            <Text style={[styles.warningText, { color: colors.ink }]}>{GMAIL_WARNING.body}</Text>
          </View>
          <ExternalSourceDisclaimer source="gmail" />
          {importFlow.dailyLimit ? (
            <DailyLimitNotice limit={importFlow.dailyLimit} style={styles.limitNotice} />
          ) : null}
          {importFlow.error || gmailConn.error ? (
            <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>
              {importFlow.error ?? gmailConn.error}
            </Text>
          ) : null}
          <Button
            label={hasAcceptedGroq ? 'Scan Gmail' : 'Continue with Gmail'}
            size="lg"
            fullWidth
            loading={gmailConn.busy}
            leftIcon={<RefreshCw size={16} color={colors.accentText} strokeWidth={2} />}
            onPress={() => {
              void handleConnect();
            }}
            testID="gmail-connect-primary"
            style={styles.cta}
          />
          <Button
            label="Add a show by hand instead"
            variant="secondary"
            size="lg"
            fullWidth
            onPress={() => router.push('/add')}
            testID="gmail-add-by-hand"
          />
          <Text style={[styles.note, { color: colors.muted }]}>
            Have a PDF ticket? Upload it on the website, under Add a show.
          </Text>
        </View>
      </SettingsSection>
    );
  };

  const footer =
    network.online && picking ? (
      <Button
        label={`Import ${importFlow.counts.selected} show${importFlow.counts.selected === 1 ? '' : 's'}`}
        size="lg"
        fullWidth
        loading={importing}
        disabled={importFlow.counts.selected === 0 || importing}
        onPress={importFlow.importSelected}
        accessibilityLabel="Import selected"
        testID="gmail-import-submit"
      />
    ) : undefined;

  return (
    <>
      <SettingsScreen
        title="Gmail"
        subtitle="Import tickets from your receipts"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/me'))}
        body={picking ? 'fill' : 'scroll'}
        footer={footer}
      >
        {renderBody()}
      </SettingsScreen>
      <GmailConsentSheet
        open={consentOpen}
        submitting={acceptGmailScan.isPending}
        onAccept={() => {
          void handleAcceptConsent();
        }}
        onCancel={handleCancelConsent}
      />
    </>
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
  center: { textAlign: 'center' },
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
  note: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: TYPE_RAMP.bodySmall.lineHeight,
    textAlign: 'center',
  },
  warning: {
    padding: 14,
    gap: 4,
    borderRadius: RADII.md,
  },
  warningTitle: {
    fontFamily: 'Figtree 700',
    fontSize: TYPE_RAMP.body.fontSize,
  },
  warningText: {
    fontFamily: 'Figtree 400',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
    lineHeight: 20,
  },
  limitNotice: {
    alignSelf: 'stretch',
  },
  error: {
    fontFamily: 'Figtree 500',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
  cta: { marginTop: 6 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 8, flexWrap: 'wrap' },
  grow: { flexGrow: 1 },
  scanningLabel: {
    fontFamily: 'Figtree 600',
    fontSize: TYPE_RAMP.body.fontSize,
    textAlign: 'center',
  },
  progressTrack: {
    height: 6,
    width: '100%',
    maxWidth: 280,
    overflow: 'hidden',
    marginTop: 8,
    borderRadius: RADII.pill,
  },
  progressBar: { height: '100%', borderRadius: RADII.pill },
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
