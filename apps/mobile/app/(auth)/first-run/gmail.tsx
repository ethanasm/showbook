/**
 * First-run last step: import past tickets from Gmail.
 *
 * "Import from Gmail" finishes the wizard and opens the Gmail import
 * (`/integrations/gmail`), which explains what is read, connects the
 * account and scans. "Not now" finishes with an empty logbook.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { FirstRunStep, StepCard } from './_components';
import { firstRunStepLabel } from '@/lib/system-states';
import { useTheme } from '@/lib/theme';
import { RADII } from '@/lib/theme-utils';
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
  const { position, finish: finishFlow } = useFirstRunFlow();
  const pos = position('gmail');
  const [pending, setPending] = React.useState(false);

  const finish = React.useCallback(async (next?: '/integrations/gmail') => {
    if (pending) return;
    setPending(true);
    try {
      await finishFlow(next);
    } finally {
      setPending(false);
    }
  }, [finishFlow, pending]);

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
      body="Showbook can find ticket emails from Ticketmaster, AXS, See Tickets and Eventbrite. You choose which shows to add. Access is read-only."
      illustration={illustration}
      primaryLabel="Import from Gmail"
      onPrimary={() => void finish('/integrations/gmail')}
      secondaryLabel="Not now"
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
    fontFamily: 'Figtree 700',
    fontSize: 14,
  },
  emailSubj: {
    fontFamily: 'Figtree 400',
    fontSize: 13,
    marginTop: 1,
  },
  matchTag: {
    fontFamily: 'Figtree 700',
    fontSize: 12,
  },
});
