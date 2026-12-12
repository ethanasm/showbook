/**
 * GmailConsentSheet — one-time Groq disclosure (GDPR Art. 6 / Art. 28)
 * shown before the first Gmail scan. Mirrors the web GmailConsentModal
 * in `apps/web/components/shows-list/ShowsListView.tsx`.
 *
 * Datebook: sentence-case copy, the Button primitive for both actions.
 */

import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { ShieldCheck } from 'lucide-react-native';

import { Sheet } from './Sheet';
import { Button } from './design-system';
import { useTheme } from '@/lib/theme';
import { TYPE_RAMP } from '@/lib/theme-utils';
import { API_URL } from '@/lib/env';

export interface GmailConsentSheetProps {
  open: boolean;
  submitting: boolean;
  onAccept: () => void;
  onCancel: () => void;
}

export function GmailConsentSheet({
  open,
  submitting,
  onAccept,
  onCancel,
}: GmailConsentSheetProps): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;

  return (
    <Sheet open={open} onClose={onCancel} fit estimatedContentHeight={400}>
      <View style={styles.container}>
        <View style={styles.iconRow}>
          <ShieldCheck size={18} color={colors.muted} />
          <Text style={[styles.eyebrow, { color: colors.muted }]}>Before we scan your email</Text>
        </View>

        <Text style={[styles.title, { color: colors.ink }]}>Tickets are extracted by AI</Text>

        <Text style={[styles.body, { color: colors.ink }]}>
          Showbook sends the matched email subject + body (first 8&nbsp;KB) to{' '}
          <Text style={styles.strong}>Groq</Text>, a third-party AI provider, to extract ticket
          details. We don&apos;t store the raw email, only the structured result you save.
        </Text>

        <Pressable
          onPress={() => {
            if (!API_URL) return;
            void Linking.openURL(`${API_URL}/privacy`);
          }}
          accessibilityRole="link"
          style={styles.linkHit}
        >
          <Text style={[styles.link, { color: colors.accentStrong }]}>View privacy policy</Text>
        </Pressable>

        <View style={styles.actions}>
          <Button
            label="Not now"
            variant="secondary"
            onPress={onCancel}
            disabled={submitting}
            testID="gmail-consent-cancel"
          />
          <Button
            label="Accept and scan"
            onPress={onAccept}
            loading={submitting}
            testID="gmail-consent-accept"
            style={styles.grow}
          />
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 16,
    gap: 12,
  },
  iconRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  eyebrow: {
    fontFamily: 'Geist Sans 600',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
  title: {
    fontFamily: 'Figtree 800',
    fontSize: TYPE_RAMP.sectionTitle.fontSize,
    lineHeight: TYPE_RAMP.sectionTitle.lineHeight,
  },
  body: {
    fontFamily: 'Geist Sans 400',
    fontSize: TYPE_RAMP.body.fontSize,
    lineHeight: 21,
  },
  strong: { fontFamily: 'Geist Sans 700' },
  linkHit: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  link: {
    fontFamily: 'Geist Sans 700',
    fontSize: TYPE_RAMP.bodySmall.fontSize,
  },
  actions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  grow: { flexGrow: 1 },
});
