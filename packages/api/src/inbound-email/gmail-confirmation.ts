/**
 * Gmail's "confirm your forwarding address" mail.
 *
 * Before Gmail will auto-forward to an address, it mails that address a
 * confirmation code and link. The address here is a robot's, so nobody can
 * read that mail: unless the app shows the code to the user, auto-forwarding
 * can never be set up. This recognises the message without an LLM call and
 * pulls out the two things the user needs.
 *
 * The sender check is a filter, not authentication. What bounds a forged
 * confirmation is that only an all-digit code and a link on a Google mail
 * host are kept, and the UI shows which Gmail account asked, so the worst a
 * forger who already knows the private address can do is show the user a
 * real Google confirmation for the wrong account.
 */

import type { EmailImportConfirmation } from '@showbook/db';

const GOOGLE_FORWARDING_SENDER = 'forwarding-noreply@google.com';
const ALLOWED_LINK_HOSTS = new Set(['mail-settings.google.com', 'mail.google.com']);
// These read mail anyone can send, so each must stay linear on any input.
const CODE_IN_SUBJECT = /\(#\s*(\d{6,12})\s*\)/;
const CODE_IN_BODY = /confirmation code\s*(?::\s*)?(\d{6,12})/i;
const LINK = /https:\/\/[a-z0-9.-]+\/mail\/[^\s<>"')\]]+/gi;
const EMAIL_ADDRESS = /[a-z0-9._%+-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+/i;

function confirmationLink(body: string): string | null {
  for (const match of body.matchAll(LINK)) {
    // The lookbehind keeps a long run of dots from being tried at every dot.
    const candidate = match[0].replace(/(?<![.,;])[.,;]+$/, '');
    try {
      const url = new URL(candidate);
      if (
        url.protocol === 'https:' &&
        ALLOWED_LINK_HOSTS.has(url.hostname) &&
        /\/mail\/(?:u\/\d+\/)?vf-/.test(url.pathname)
      ) {
        return url.toString();
      }
    } catch {
      // Not a URL after all: keep looking.
    }
  }
  return null;
}

export function detectGmailForwardingConfirmation(email: {
  fromAddress: string;
  subject: string;
  body: string;
}): EmailImportConfirmation | null {
  if (email.fromAddress.toLowerCase() !== GOOGLE_FORWARDING_SENDER) return null;

  const code =
    CODE_IN_SUBJECT.exec(email.subject)?.[1] ?? CODE_IN_BODY.exec(email.body)?.[1] ?? null;
  const url = confirmationLink(email.body);
  if (!code && !url) return null;

  const requester =
    EMAIL_ADDRESS.exec(email.subject)?.[0] ?? EMAIL_ADDRESS.exec(email.body)?.[0] ?? null;
  return { code, url, requester: requester ? requester.toLowerCase() : null };
}
