import { render } from '@react-email/render';
import { DailyDigest, type DailyDigestProps } from './DailyDigest';
import { HealthSummary, type HealthSummaryProps } from './HealthSummary';
import { Renewal, type RenewalProps } from './Renewal';
import { Withdrawal, type WithdrawalProps } from './Withdrawal';
import { createElement } from 'react';

export async function renderDailyDigest(
  props: DailyDigestProps,
): Promise<string> {
  return render(createElement(DailyDigest, props));
}

export async function renderHealthSummary(
  props: HealthSummaryProps,
): Promise<string> {
  return render(createElement(HealthSummary, props));
}

export async function renderRenewal(props: RenewalProps): Promise<string> {
  return render(createElement(Renewal, props));
}

export async function renderWithdrawal(props: WithdrawalProps): Promise<string> {
  return render(createElement(Withdrawal, props));
}
