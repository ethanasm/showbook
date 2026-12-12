/**
 * First-run step 5 of 5 — Gmail import (informational).
 *
 * Mobile Gmail OAuth scope-elevation isn't built yet (tracked in the
 * knowledge-vault backlog). To avoid teasing a feature
 * the user can't actually use, both CTAs simply mark first-run
 * complete and route into the main app — the illustration + body
 * still teach what the Gmail scan does on the web.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { FirstRunStep, StepCard } from './_components';
import { firstRunStepLabel } from '@/lib/system-states';
import { ExternalSourceDisclaimer } from '../../../components/ExternalSourceDisclaimer';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
import { useAuth } from '@/lib/auth';
import { useFirstRunFlow } from '@/lib/useFirstRunFlow';

interface MockEmail {
  from: string;
  subj: string;
  match: boolean;
}

const SAMPLE_EMAILS: MockEmail[] = [
  { from: 'Ticketmaster', subj: 'Your tickets for No Doubt · May 8', match: true },
  { from: 'AXS', subj: 'Order confirmed: Hadestown · Apr 18', match: true },
  { from: 'See Tickets', subj: 'Bleachers tickets · Sep 17', match: true },
  { from: 'Mom', subj: 'Re: Easter weekend?', match: false },
  { from: 'LinkedIn', subj: '5 new connection requests', match: false },
];

export default function FirstRunGmail(): React.JSX.Element {
  const { tokens } = useTheme();
  const { colors } = tokens;
  const router = useRouter();
  const { markFirstRunComplete } = useAuth();
  const { position } = useFirstRunFlow();
  const pos = position('gmail');
  const [pending, setPending] = React.useState(false);

  const finish = React.useCallback(async () => {
    if (pending) return;
    setPending(true);
    try {
      await markFirstRunComplete();
      router.replace('/(tabs)');
    } finally {
      setPending(false);
    }
  }, [markFirstRunComplete, pending, router]);

  const illustration = (
    <StepCard padded={false}>
      {SAMPLE_EMAILS.map((e, i) => (
        <View
          key={e.from + e.subj}
          style={[
            styles.emailRow,
            {
              borderTopColor: colors.rule,
              borderTopWidth: i === 0 ? 0 : StyleSheet.hairlineWidth,
              opacity: e.match ? 1 : 0.45,
            },
          ]}
        >
          <View
            style={[styles.emailDot, { backgroundColor: e.match ? colors.accent : colors.ruleStrong }]}
          />
          <View style={styles.emailBody}>
            <Text style={[styles.emailFrom, { color: colors.ink }]} numberOfLines={1}>
              {e.from}
            </Text>
            <Text style={[styles.emailSubj, { color: colors.muted }]} numberOfLines={1}>
              {e.subj}
            </Text>
          </View>
          {e.match ? (
            <Text style={[styles.matchTag, { color: colors.accentStrong }]}>Match</Text>
          ) : null}
        </View>
      ))}
    </StepCard>
  );

  return (
    <FirstRunStep
      step={pos.step}
      total={pos.total}
      eyebrow={firstRunStepLabel(pos.step, pos.total, true)}
      title="Pull in past tickets."
      body="On the web, Showbook can scan your inbox for ticket confirmations from Ticketmaster, AXS, See Tickets, and Eventbrite — and pre-build your archive in seconds. Mobile Gmail import is coming."
      illustration={illustration}
      footer={
        <View style={styles.disclaimerFooter}>
          <ExternalSourceDisclaimer source="gmail" />
        </View>
      }
      primaryLabel="Got it"
      onPrimary={() => void finish()}
      secondaryLabel="Start with an empty showbook"
      onSecondary={() => void finish()}
      onSkip={() => void finish()}
      pending={pending}
    />
  );
}

const styles = StyleSheet.create({
  emailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 16,
  },
  emailDot: {
    width: 8,
    height: 8,
    borderRadius: RADII.pill,
  },
  emailBody: {
    flex: 1,
    minWidth: 0,
  },
  emailFrom: {
    fontFamily: 'Geist Sans 700',
    fontSize: 14,
  },
  emailSubj: {
    fontFamily: 'Geist Sans 400',
    fontSize: 13,
    marginTop: 1,
  },
  matchTag: {
    fontFamily: 'Geist Sans 700',
    fontSize: 12,
  },
  disclaimerFooter: {
    width: '100%',
  },
});
