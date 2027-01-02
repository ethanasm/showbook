/**
 * The words of "Import tickets", the list behind Import on Add, and of the two
 * sources that need explaining: forwarding an email and sharing a Wallet pass.
 */

import { PASS_EMAILS, type PlanStatus } from './plans';

export const IMPORT_LIST = {
  title: 'Import tickets',
  intro: 'Choose what you have. You’ll review it before saving.',
  from: 'Import from',
  email: { title: 'Forward an email', detail: 'Receipts, presales and venue updates' },
  wallet: { title: 'Apple Wallet', detail: 'Share a pass from your iPhone' },
  flyer: { title: 'Scan a flyer', detail: 'Review a poster or playbill' },
  poster: { title: 'Festival poster', detail: 'Reads the lineup, name and dates' },
  pdf: { title: 'PDF ticket', detail: 'Use a ticket file' },
  link: { title: 'Ticketmaster link', detail: 'Start from an event page' },
  byHand: 'Enter details by hand',
  draft: 'Your draft stays here',
  draftText: 'Return to manual entry at any time. We’ll keep what you typed.',
} as const;

/** Why a Ticketmaster link filled nothing in. */
export function linkProblem(error: unknown): string {
  const code = (error as { data?: { code?: unknown } | null } | null)?.data?.code;
  return code === 'NOT_FOUND' || code === 'BAD_REQUEST'
    ? 'We couldn’t find that event. Check the link and try again.'
    : 'Ticketmaster didn’t answer. Try again in a moment.';
}

export const FORWARD_WORDS = {
  title: 'Forward an email',
  intro: 'Send receipts and updates to your private Showbook address.',
  source: 'Ticket emails',
  sourceText: 'Forward only the messages you choose.',
  ask: 'Turn on forwarding?',
  askText:
    'Mail you forward is sent to Groq, a third-party AI provider, to extract ticket details, presale times and codes, and news from the venue. Showbook keeps what it finds, not the email.',
  separate: 'Separate permission',
  separateText: 'This does not connect your inbox or enable other AI features. Turn it off in Settings at any time.',
  byHand: 'Enter manually',
  turnOn: 'Turn on forwarding',
  onTitle: 'Ticket emails',
  onIntro: 'Forward a message, then check the details here.',
  address: 'Your private address',
  copy: 'Copy address',
  addressText: 'Anyone with this address can send items to your review list. Keep it private.',
  waiting: 'Ready to review',
  nothing: 'Nothing waiting. A forwarded email shows up here within a minute or so.',
  off: 'Not available here',
  offText: 'This Showbook server has no inbound mail address set up.',
  failed: 'We couldn’t load your ticket emails. Try again.',
} as const;

export const WALLET_WORDS = {
  title: 'Import from Wallet',
  intro: 'Use a supported ticket on your iPhone.',
  source: 'On your iPhone',
  sourceText: 'Wallet reads use no AI allowance.',
  share: 'Share a pass with Showbook',
  steps: [
    'On your iPhone, open your ticket in Wallet, or its attachment in Mail.',
    'Tap Share, then choose Showbook.',
    'Review the seat and time. Nothing is saved before that.',
  ],
  hidden: 'If the issuer hides Share, enter the details by hand. Keep the original pass for admission.',
  email: 'Use an email instead',
} as const;

/** What a free show pass has left for imports. Null without one. */
export function passAllowance(plan: Pick<PlanStatus, 'pass' | 'passEmails'> | null | undefined): { title: string; text: string } | null {
  if (!plan?.pass) return null;
  const { title, day, start } = plan.pass;
  return {
    title: [title, [day, start].filter(Boolean).join(', ')].filter(Boolean).join(' · '),
    text: `${plan.passEmails} of ${PASS_EMAILS} emails used. Wallet uses none.`,
  };
}
