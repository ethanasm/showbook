/**
 * Pure parts of ticket import by email forwarding: address shape, request
 * signature, MIME parsing, undoing a manual forward, and spotting Gmail's
 * forwarding-confirmation mail. The database-backed pipeline is covered by
 * `email-forwarding.integration.test.ts`.
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, createHash } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import {
  forwardingAddress,
  generateForwardingToken,
  inboundEmailConfig,
  inboundEmailMaxBytes,
  inboundEmailsPerDay,
  parseRecipientToken,
  type InboundEmailConfig,
} from '../inbound-email/config';
import { checkInboundHeaders, signInboundEmail, verifyInboundSignature } from '../inbound-email/signature';
import { LlmCallError } from '../llm-call';
import { parseInboundMime, pickBody, INBOUND_MAX_PDFS, INBOUND_PDF_MAX_BYTES } from '../inbound-email/mime';
import { unwrapForwardedEmail } from '../inbound-email/forwarded';
import { detectGmailForwardingConfirmation } from '../inbound-email/gmail-confirmation';
import { isDailyLimit } from '../inbound-email/charge';
import { inboundMessageKey, isIsoDate } from '../inbound-email/process';
import { isSameShow, mergeTicket } from '../ticket-match';

const SECRET = 'x'.repeat(40);
const ENV_KEYS = [
  'INBOUND_EMAIL_DOMAIN',
  'INBOUND_EMAIL_SECRET',
  'INBOUND_EMAIL_ADDRESS_MODE',
  'INBOUND_EMAIL_MAILBOX',
  'SHOWBOOK_INBOUND_EMAILS_PER_DAY',
  'SHOWBOOK_INBOUND_EMAIL_MAX_BYTES',
] as const;

function setEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string>>): void {
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, values);
}

afterEach(() => setEnv({}));

const subaddress: InboundEmailConfig = {
  domain: 'in.example.test',
  secret: SECRET,
  mode: 'subaddress',
  mailbox: 'tickets',
};
const catchall: InboundEmailConfig = { ...subaddress, mode: 'catchall' };
const TOKEN = 'abcdefghijklmnopqrstuvwx';

describe('inboundEmailConfig', () => {
  it('is off until both the domain and a long enough secret are set', () => {
    setEnv({});
    assert.equal(inboundEmailConfig(), null);
    setEnv({ INBOUND_EMAIL_DOMAIN: 'in.example.test' });
    assert.equal(inboundEmailConfig(), null);
    setEnv({ INBOUND_EMAIL_DOMAIN: 'in.example.test', INBOUND_EMAIL_SECRET: 'short' });
    assert.equal(inboundEmailConfig(), null);
    setEnv({ INBOUND_EMAIL_DOMAIN: 'not a domain', INBOUND_EMAIL_SECRET: SECRET });
    assert.equal(inboundEmailConfig(), null);
  });

  it('defaults to subaddress mode on the tickets mailbox', () => {
    setEnv({ INBOUND_EMAIL_DOMAIN: ' In.Example.Test ', INBOUND_EMAIL_SECRET: SECRET });
    assert.deepEqual(inboundEmailConfig(), subaddress);
  });

  it('reads the mode and a custom mailbox, ignoring an invalid mailbox', () => {
    setEnv({
      INBOUND_EMAIL_DOMAIN: 'example.test',
      INBOUND_EMAIL_SECRET: SECRET,
      INBOUND_EMAIL_ADDRESS_MODE: 'catchall',
      INBOUND_EMAIL_MAILBOX: 'Shows',
    });
    assert.deepEqual(inboundEmailConfig(), {
      domain: 'example.test',
      secret: SECRET,
      mode: 'catchall',
      mailbox: 'shows',
    });
    setEnv({
      INBOUND_EMAIL_DOMAIN: 'example.test',
      INBOUND_EMAIL_SECRET: SECRET,
      INBOUND_EMAIL_MAILBOX: 'bad+box',
    });
    assert.equal(inboundEmailConfig()?.mailbox, 'tickets');
  });

  it('reads the caps with defaults', () => {
    setEnv({});
    assert.equal(inboundEmailsPerDay(), 25);
    assert.equal(inboundEmailMaxBytes(), 5 * 1024 * 1024);
    setEnv({ SHOWBOOK_INBOUND_EMAILS_PER_DAY: '3', SHOWBOOK_INBOUND_EMAIL_MAX_BYTES: '1000' });
    assert.equal(inboundEmailsPerDay(), 3);
    assert.equal(inboundEmailMaxBytes(), 1000);
    setEnv({ SHOWBOOK_INBOUND_EMAILS_PER_DAY: '-1', SHOWBOOK_INBOUND_EMAIL_MAX_BYTES: 'abc' });
    assert.equal(inboundEmailsPerDay(), 25);
    assert.equal(inboundEmailMaxBytes(), 5 * 1024 * 1024);
  });
});

describe('forwarding address', () => {
  it('generates 24-character base32 tokens that do not repeat', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const token = generateForwardingToken();
      assert.match(token, /^[a-z2-7]{24}$/);
      seen.add(token);
    }
    assert.equal(seen.size, 200);
  });

  it('formats and parses both address shapes', () => {
    assert.equal(forwardingAddress(TOKEN, subaddress), `tickets+${TOKEN}@in.example.test`);
    assert.equal(forwardingAddress(TOKEN, catchall), `tix-${TOKEN}@in.example.test`);
    for (const config of [subaddress, catchall]) {
      assert.equal(parseRecipientToken(forwardingAddress(TOKEN, config), config), TOKEN);
    }
    // Either shape parses whatever the mode, so a mode switch strands no one.
    assert.equal(parseRecipientToken(`tix-${TOKEN}@in.example.test`, subaddress), TOKEN);
    assert.equal(parseRecipientToken(`anything+${TOKEN}@in.example.test`, catchall), TOKEN);
    assert.equal(parseRecipientToken(`  <Tickets+${TOKEN.toUpperCase()}@IN.EXAMPLE.TEST> `, subaddress), TOKEN);
  });

  it('rejects other domains and malformed tokens', () => {
    assert.equal(parseRecipientToken(`tickets+${TOKEN}@evil.test`, subaddress), null);
    assert.equal(parseRecipientToken('tickets@in.example.test', subaddress), null);
    assert.equal(parseRecipientToken('tickets+short@in.example.test', subaddress), null);
    assert.equal(parseRecipientToken(`tickets+${TOKEN}x@in.example.test`, subaddress), null);
    assert.equal(parseRecipientToken('no-at-sign', subaddress), null);
    assert.equal(parseRecipientToken('@in.example.test', subaddress), null);
  });
});

describe('inbound signature', () => {
  const body = new TextEncoder().encode('raw message');
  const recipient = `tickets+${TOKEN}@in.example.test`;
  const nowMs = 1_800_000_000_000;
  const timestamp = String(nowMs / 1000);
  const signature = signInboundEmail({ secret: SECRET, timestamp, recipient, body });

  it('matches the scheme the Worker implements', () => {
    const bodyHash = createHash('sha256').update(body).digest('hex');
    const expected = createHmac('sha256', SECRET)
      .update(`${timestamp}.${recipient}.${bodyHash}`)
      .digest('hex');
    assert.equal(signature, expected);
  });

  it('accepts a fresh, matching signature', () => {
    assert.equal(
      verifyInboundSignature({ secret: SECRET, timestamp, recipient, signature, body, nowMs }),
      null,
    );
    assert.equal(
      verifyInboundSignature({
        secret: SECRET,
        timestamp,
        recipient,
        signature: ` ${signature.toUpperCase()} `,
        body,
        nowMs,
      }),
      null,
    );
  });

  it('rejects missing parts, stale timestamps and any tampering', () => {
    const base = { secret: SECRET, timestamp, recipient, signature, body, nowMs };
    assert.equal(verifyInboundSignature({ ...base, signature: null }), 'missing');
    assert.equal(verifyInboundSignature({ ...base, timestamp: null }), 'missing');
    assert.equal(verifyInboundSignature({ ...base, recipient: null }), 'missing');
    assert.equal(verifyInboundSignature({ ...base, timestamp: 'soon' }), 'stale');
    assert.equal(verifyInboundSignature({ ...base, nowMs: nowMs + 301_000 }), 'stale');
    assert.equal(verifyInboundSignature({ ...base, nowMs: nowMs - 301_000 }), 'stale');
    assert.equal(verifyInboundSignature({ ...base, secret: 'y'.repeat(40) }), 'mismatch');
    assert.equal(verifyInboundSignature({ ...base, signature: 'abc' }), 'mismatch');
    assert.equal(
      verifyInboundSignature({ ...base, recipient: 'tickets+other@in.example.test' }),
      'mismatch',
    );
    assert.equal(
      verifyInboundSignature({ ...base, body: new TextEncoder().encode('other') }),
      'mismatch',
    );
  });

  it('checks the headers on their own, before there is a body', () => {
    const now = 1_800_000_000;
    const ok = { timestamp: String(now), recipient: 'tickets+x@in.example.test', signature: 'a'.repeat(64) };
    assert.equal(checkInboundHeaders({ ...ok, nowMs: now * 1000 }), null);
    assert.equal(checkInboundHeaders({ ...ok, signature: ` ${'A'.repeat(64)} `, nowMs: now * 1000 }), null);
    assert.equal(checkInboundHeaders({ ...ok, signature: null, nowMs: now * 1000 }), 'missing');
    assert.equal(checkInboundHeaders({ ...ok, recipient: null, nowMs: now * 1000 }), 'missing');
    assert.equal(checkInboundHeaders({ ...ok, timestamp: null, nowMs: now * 1000 }), 'missing');
    assert.equal(checkInboundHeaders({ ...ok, timestamp: 'soon', nowMs: now * 1000 }), 'stale');
    assert.equal(checkInboundHeaders({ ...ok, nowMs: (now + 301) * 1000 }), 'stale');
    // Not a SHA-256 in hex: no point reading the body to find that out.
    assert.equal(checkInboundHeaders({ ...ok, signature: 'abc', nowMs: now * 1000 }), 'mismatch');
    assert.equal(checkInboundHeaders({ ...ok, signature: 'z'.repeat(64), nowMs: now * 1000 }), 'mismatch');
    assert.equal(checkInboundHeaders(ok), 'stale');
  });

  it('uses the clock when no time is given', () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = signInboundEmail({ secret: SECRET, timestamp: ts, recipient, body });
    assert.equal(
      verifyInboundSignature({ secret: SECRET, timestamp: ts, recipient, signature: sig, body }),
      null,
    );
  });
});

const CRLF = '\r\n';
function mime(lines: string[]): Uint8Array {
  return new TextEncoder().encode(lines.join(CRLF));
}

describe('parseInboundMime', () => {
  it('reads headers and prefers a substantial plain-text part', async () => {
    const plain = 'Your tickets for Radiohead at Madison Square Garden. '.repeat(4);
    const parsed = await parseInboundMime(
      mime([
        'From: "Ticketmaster" <Orders@Ticketmaster.test>',
        'To: someone@example.test',
        'Subject: Your order confirmation',
        'Date: Tue, 04 Mar 2025 10:12:00 +0000',
        'Message-ID: <abc123@ticketmaster.test>',
        'MIME-Version: 1.0',
        'Content-Type: multipart/alternative; boundary="b1"',
        '',
        '--b1',
        'Content-Type: text/plain; charset=utf-8',
        '',
        plain,
        '--b1',
        'Content-Type: text/html; charset=utf-8',
        '',
        '<p>short</p>',
        '--b1--',
        '',
      ]),
    );
    assert.equal(parsed.subject, 'Your order confirmation');
    assert.equal(parsed.from, 'Ticketmaster <orders@ticketmaster.test>');
    assert.equal(parsed.fromAddress, 'orders@ticketmaster.test');
    assert.equal(parsed.messageId, '<abc123@ticketmaster.test>');
    assert.equal(new Date(parsed.date).toISOString(), '2025-03-04T10:12:00.000Z');
    assert.equal(parsed.body, plain.trim());
    assert.deepEqual(parsed.pdfs, []);
  });

  it('falls back to stripped HTML and tolerates missing headers', async () => {
    const parsed = await parseInboundMime(
      mime([
        'Content-Type: text/html; charset=utf-8',
        '',
        '<html><style>p{color:red}</style><body><p>Doors open 7pm</p><p>Section 104</p></body></html>',
      ]),
    );
    assert.equal(parsed.subject, '');
    assert.equal(parsed.from, '');
    assert.equal(parsed.fromAddress, '');
    assert.equal(parsed.date, '');
    assert.equal(parsed.messageId, null);
    assert.match(parsed.body, /Doors open 7pm\s+Section 104/);
    assert.ok(!parsed.body.includes('color:red'));
  });

  it('keeps PDF attachments within the caps and skips everything else', async () => {
    const pdf = Buffer.from('%PDF-1.4 fake').toString('base64');
    const part = (name: string, type: string, data: string) => [
      '--b2',
      `Content-Type: ${type}; name="${name}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${name}"`,
      '',
      data,
    ];
    const big = Buffer.alloc(INBOUND_PDF_MAX_BYTES + 1, 0x41).toString('base64');
    const parsed = await parseInboundMime(
      mime([
        'From: a@example.test',
        'Subject: tickets attached',
        'MIME-Version: 1.0',
        'Content-Type: multipart/mixed; boundary="b2"',
        '',
        '--b2',
        'Content-Type: text/plain',
        '',
        'see attached',
        ...part('logo.png', 'image/png', pdf),
        ...part('huge.pdf', 'application/pdf', big),
        ...part('empty.pdf', 'application/pdf', ''),
        ...part('one.pdf', 'application/pdf', pdf),
        // A PDF sent with a generic content type is still picked up by name.
        ...part('two.PDF', 'application/octet-stream', pdf),
        ...part('three.pdf', 'application/pdf', pdf),
        ...part('four.pdf', 'application/pdf', pdf),
        '--b2--',
        '',
      ]),
    );
    assert.equal(parsed.from, 'a@example.test');
    assert.deepEqual(
      parsed.pdfs.map((p) => p.filename),
      ['one.pdf', 'two.PDF', 'three.pdf'],
    );
    assert.equal(parsed.pdfs.length, INBOUND_MAX_PDFS);
    assert.equal(Buffer.from(parsed.pdfs[0]!.bytes).toString(), '%PDF-1.4 fake');
  });
});

describe('pickBody', () => {
  it('chooses between plain text and HTML the way the Gmail scan does', () => {
    const long = 'x'.repeat(150);
    assert.equal(pickBody(long, '<p>hi</p>'), long);
    assert.equal(pickBody('short', '<p>the html body</p>'), 'the html body');
    assert.equal(pickBody('short', undefined), 'short');
    assert.equal(pickBody(undefined, undefined), '');
  });
});

describe('unwrapForwardedEmail', () => {
  const original = {
    subject: 'Your Ticketmaster order',
    from: 'Ticketmaster <orders@ticketmaster.test>',
    date: 'Tue, 04 Mar 2025 10:12:00 +0000',
    body: 'Radiohead, Madison Square Garden, Section 104',
  };

  it('leaves an auto-forwarded message as it is', () => {
    assert.deepEqual(unwrapForwardedEmail(original), { forwarded: false, ...original });
    assert.equal(unwrapForwardedEmail({ ...original, date: '' }).date, null);
  });

  it('reads the original headers out of a Gmail forward', () => {
    const unwrapped = unwrapForwardedEmail({
      subject: 'Fwd: Your Ticketmaster order',
      from: 'Me <me@example.test>',
      date: 'Sat, 12 Dec 2026 09:00:00 +0000',
      body: [
        'here you go',
        '',
        '---------- Forwarded message ---------',
        'From: Ticketmaster <orders@ticketmaster.test>',
        'Date: Mon, Mar 4, 2019 at 10:12 AM',
        'Subject: Your Ticketmaster order',
        'To: <me@example.test>',
        '',
        'Radiohead, Madison Square Garden, Section 104',
      ].join('\n'),
    });
    assert.equal(unwrapped.forwarded, true);
    assert.equal(unwrapped.from, 'Ticketmaster <orders@ticketmaster.test>');
    assert.equal(unwrapped.subject, 'Your Ticketmaster order');
    assert.equal(unwrapped.body, 'Radiohead, Madison Square Garden, Section 104');
    // The original date, not the day it was forwarded.
    assert.equal(new Date(unwrapped.date!).getFullYear(), 2019);
  });

  it('reads an Apple Mail forward', () => {
    const unwrapped = unwrapForwardedEmail({
      subject: 'Fwd: Your AXS tickets',
      from: 'Me <me@example.test>',
      date: 'Sat, 12 Dec 2026 09:00:00 +0000',
      body: [
        'Begin forwarded message:',
        '',
        '> From: AXS <tickets@axs.test>',
        '> Subject: Your AXS tickets',
        '> Date: March 4, 2019 at 10:12:00 AM EST',
        '> To: me@example.test',
        '>',
        '> Phoebe Bridgers at the Greek Theatre',
      ].join('\n'),
    });
    assert.equal(unwrapped.from, 'AXS <tickets@axs.test>');
    assert.equal(new Date(unwrapped.date!).toISOString(), '2019-03-04T15:12:00.000Z');
    assert.match(unwrapped.body, /Phoebe Bridgers at the Greek Theatre/);
  });

  it('reads an Outlook forward that has no Fwd subject', () => {
    const unwrapped = unwrapForwardedEmail({
      subject: 'tickets',
      from: 'Me <me@example.test>',
      date: 'Sat, 12 Dec 2026 09:00:00 +0000',
      body: [
        'My signature',
        'From: the desk of me',
        '',
        '-----Original Message-----',
        'From: DICE <no-reply@dice.test>',
        'Sent: Monday, March 4, 2019 10:12 AM',
        'To: me@example.test',
        'Subject: You are going to Big Thief',
        '',
        'Big Thief at Brooklyn Steel',
      ].join('\r\n'),
    });
    assert.equal(unwrapped.forwarded, true);
    assert.equal(unwrapped.from, 'DICE <no-reply@dice.test>');
    assert.equal(unwrapped.subject, 'You are going to Big Thief');
    assert.equal(new Date(unwrapped.date!).getFullYear(), 2019);
    assert.equal(unwrapped.body, 'Big Thief at Brooklyn Steel');
  });

  it('drops the date when the forward block has none it can read', () => {
    const noDate = unwrapForwardedEmail({
      subject: 'FW: Fwd: tickets',
      from: 'Me <me@example.test>',
      date: 'Sat, 12 Dec 2026 09:00:00 +0000',
      body: ['From: Box Office <box@venue.test>', 'Subject: Tickets', 'Date: le 4 mars', '', 'Hamilton'].join('\n'),
    });
    assert.equal(noDate.subject, 'Tickets');
    assert.equal(noDate.date, null);
    assert.equal(noDate.body, 'Hamilton');

    const blankDate = unwrapForwardedEmail({
      subject: 'Fwd: tickets',
      from: 'Me <me@example.test>',
      date: 'Sat, 12 Dec 2026 09:00:00 +0000',
      body: ['From: Box Office <box@venue.test>', 'To: me@example.test', '', 'Hamilton'].join('\n'),
    });
    assert.equal(blankDate.subject, 'tickets');
    assert.equal(blankDate.date, null);
  });

  it('keeps the body and admits the date is unknown when there is no header block', () => {
    const unwrapped = unwrapForwardedEmail({
      subject: 'Fwd: tickets',
      from: 'Me <me@example.test>',
      date: 'Sat, 12 Dec 2026 09:00:00 +0000',
      body: 'Subject: only one header line here\nRadiohead at MSG',
    });
    assert.deepEqual(unwrapped, {
      forwarded: true,
      subject: 'tickets',
      from: 'Me <me@example.test>',
      date: null,
      body: 'Subject: only one header line here\nRadiohead at MSG',
    });
  });
});

describe('unwrapForwardedEmail on a large hostile body', () => {
  it('treats an over-long date as unknown', () => {
    const dated = (gap: string) =>
      unwrapForwardedEmail({
        subject: 'Fwd: x',
        from: 'a@example.test',
        date: '',
        body: `From: b@example.test\nDate: Dec 3, 2026${gap}3:00 PM\n\nhi`,
      }).date;
    assert.ok(dated(' at '));
    assert.equal(dated(' '.repeat(200)), null);
  });

  it('stays fast', () => {
    const started = process.cpuUsage();
    const marker = 'Forwarded message\nFrom: a@example.test\n';
    for (const [start, piece, end] of [
      ['', '\n', 'x'],
      ['', '-', 'x'],
      ['', '> \n', 'x'],
      [`${marker}Date: 2020`, ' ', 'x'],
      [`${marker}To:`, ' ', 'a\rb'],
      ['', 'From: a\n', ''],
    ] as const) {
      const body = `${start}${piece.repeat(Math.floor(500_000 / piece.length))}${end}`;
      unwrapForwardedEmail({ subject: 'Fwd: x', from: 'a@example.test', date: '', body });
    }
    const { user, system } = process.cpuUsage(started);
    assert.ok((user + system) / 1e6 < 10);
  });
});

describe('detectGmailForwardingConfirmation', () => {
  const body = [
    'someone@gmail.test has requested to automatically forward mail to your email address.',
    'Confirmation code: 123456789',
    '',
    'To allow this, click the link below to confirm the request:',
    'https://mail-settings.google.com/mail/vf-%5BANGjdJ_abc%5D-XyZ123.',
    '',
    "If you click the link and it appears to be broken, please copy and paste it into a new browser window.",
  ].join('\n');

  it('extracts the code, the link and who asked', () => {
    assert.deepEqual(
      detectGmailForwardingConfirmation({
        fromAddress: 'Forwarding-NoReply@google.com',
        subject: '(#123456789) Gmail Forwarding Confirmation - Receive Mail from someone@gmail.test',
        body,
      }),
      {
        code: '123456789',
        url: 'https://mail-settings.google.com/mail/vf-%5BANGjdJ_abc%5D-XyZ123',
        requester: 'someone@gmail.test',
      },
    );
  });

  it('stays fast on a large hostile body', () => {
    // CPU time, because a busy CI machine stretches the clock.
    const started = process.cpuUsage();
    const link = 'https://mail.google.com/mail/vf-';
    for (const [start, piece] of [
      [link, '.'],
      ['confirmation code', ' '],
      ['', 'a'],
      ['', 'a@'],
      ['a@', 'a.'],
      ['', 'https://'],
      ['', link],
    ] as const) {
      const hostile = `${start}${piece.repeat(Math.floor(250_000 / piece.length))} x`;
      for (const text of [hostile, hostile.replace(/ x$/, 'x')]) {
        detectGmailForwardingConfirmation({
          fromAddress: 'forwarding-noreply@google.com',
          subject: 'Confirmation',
          body: text,
        });
      }
    }
    const { user, system } = process.cpuUsage(started);
    assert.ok((user + system) / 1e6 < 10);
  });

  it('falls back to the body for the code and the requester', () => {
    assert.deepEqual(
      detectGmailForwardingConfirmation({
        fromAddress: 'forwarding-noreply@google.com',
        subject: 'Confirmation',
        body,
      }),
      {
        code: '123456789',
        url: 'https://mail-settings.google.com/mail/vf-%5BANGjdJ_abc%5D-XyZ123',
        requester: 'someone@gmail.test',
      },
    );
  });

  it('ignores any other sender', () => {
    assert.equal(
      detectGmailForwardingConfirmation({
        fromAddress: 'forwarding-noreply@evil.test',
        subject: '(#123456789) Gmail Forwarding Confirmation',
        body,
      }),
      null,
    );
  });

  it('keeps only links on a Google mail host with the confirmation path', () => {
    const result = detectGmailForwardingConfirmation({
      fromAddress: 'forwarding-noreply@google.com',
      subject: '(#987654321) Gmail Forwarding Confirmation',
      body: [
        'https://evil.test/mail/vf-abc',
        'https://mail.google.com/mail/u/0/#inbox',
        'https://mail-settings.google.com.evil.test/mail/vf-abc',
        'https://mail.google.com/mail/u/1/vf-real-one',
      ].join('\n'),
    });
    assert.deepEqual(result, {
      code: '987654321',
      url: 'https://mail.google.com/mail/u/1/vf-real-one',
      requester: null,
    });
  });

  it('accepts a link with no code, and nothing at all is not a confirmation', () => {
    assert.deepEqual(
      detectGmailForwardingConfirmation({
        fromAddress: 'forwarding-noreply@google.com',
        subject: 'Confirm',
        body: 'https://mail-settings.google.com/mail/vf-abc',
      }),
      { code: null, url: 'https://mail-settings.google.com/mail/vf-abc', requester: null },
    );
    assert.equal(
      detectGmailForwardingConfirmation({
        fromAddress: 'forwarding-noreply@google.com',
        subject: 'Your forwarding was turned off',
        body: 'Nothing to confirm. See https://evil.test/mail/vf-x and https://[bad/mail/x',
      }),
      null,
    );
  });
});

describe('pipeline helpers', () => {
  const ticket = {
    headliner: 'Radiohead',
    production_name: null,
    venue_name: null,
    venue_city: null,
    venue_state: null,
    date: '2025-07-04',
    seat: null,
    price: null,
    ticket_count: null,
    kind_hint: null,
    confidence: 'high' as const,
  };

  it('keys a message by its Message-ID, else by its bytes', () => {
    const raw = new TextEncoder().encode('abc');
    assert.equal(inboundMessageKey('<id@x>', raw), inboundMessageKey('<id@x>', new Uint8Array()));
    assert.notEqual(inboundMessageKey('<id@x>', raw), inboundMessageKey('<other@x>', raw));
    assert.equal(inboundMessageKey(null, raw), createHash('sha256').update(raw).digest('hex'));
    assert.notEqual(inboundMessageKey(null, raw), inboundMessageKey(null, new TextEncoder().encode('abd')));
  });

  it('treats the same headliner on the same day as one show', () => {
    assert.equal(isSameShow(ticket, { ...ticket, headliner: ' radiohead ' }), true);
    // The same night a year later is another show.
    assert.equal(isSameShow(ticket, { ...ticket, date: '2026-07-04' }), false);
    // So is the matinee.
    assert.equal(isSameShow({ ...ticket, time: '19:00' }, { ...ticket, time: '13:00' }), false);
    assert.equal(isSameShow({ ...ticket, time: '19:00' }, ticket), true);
    assert.equal(isSameShow(ticket, { ...ticket, date: '2025-07-05' }), false);
    assert.equal(isSameShow(ticket, { ...ticket, headliner: 'Wilco' }), false);
  });

  it('needs a matching venue to merge a ticket that has no date', () => {
    const atMsg = { ...ticket, venue_name: 'Madison Square Garden' };
    assert.equal(isSameShow(atMsg, { ...atMsg, date: null, venue_name: ' madison square garden ' }), true);
    assert.equal(isSameShow({ ...atMsg, date: null }, atMsg), true);
    // An undated ticket must not swallow every other show by the artist.
    assert.equal(isSameShow(atMsg, { ...atMsg, date: null, venue_name: 'The Forum' }), false);
    assert.equal(isSameShow(atMsg, { ...atMsg, date: null, venue_name: null }), false);
    assert.equal(isSameShow(ticket, { ...ticket, date: null }), false);
    assert.equal(isSameShow({ ...ticket, date: null }, { ...ticket, date: null, venue_name: '  ' }), false);
  });

  it('fills gaps when merging and never overwrites', () => {
    const merged = mergeTicket(
      { ...ticket, seat: 'GA', venue_name: 'MSG' },
      {
        ...ticket,
        date: '2025-07-05',
        seat: 'Section 104',
        venue_name: 'Other',
        venue_city: 'New York',
        venue_state: 'NY',
        production_name: 'Tour',
        price: '95.00',
        ticket_count: 2,
        kind_hint: 'concert',
      },
    );
    assert.deepEqual(merged, {
      ...ticket,
      seat: 'GA',
      venue_name: 'MSG',
      venue_city: 'New York',
      venue_state: 'NY',
      production_name: 'Tour',
      price: '95.00',
      ticket_count: 2,
      kind_hint: 'concert',
    });
  });

  it('accepts only real calendar days as dates', () => {
    assert.equal(isIsoDate('2025-07-04'), true);
    assert.equal(isIsoDate('2024-02-29'), true);
    for (const bad of ['2025-02-30', '2025-13-01', 'next friday', '2025-7-4', '07/04/2025', '', null, undefined]) {
      assert.equal(isIsoDate(bad), false);
    }
  });

  it('recognises a daily-limit refusal', () => {
    assert.equal(isDailyLimit(new TRPCError({ code: 'TOO_MANY_REQUESTS' })), true);
    assert.equal(isDailyLimit(new TRPCError({ code: 'BAD_REQUEST' })), false);
    assert.equal(isDailyLimit(new Error('TOO_MANY_REQUESTS')), false);
    assert.equal(isDailyLimit(null), false);
    // The global budget gate reaches callers wrapped by `withLlmRetry`.
    const wrapped = new LlmCallError('budget', new TRPCError({ code: 'TOO_MANY_REQUESTS' }));
    assert.equal(isDailyLimit(wrapped), true);
    assert.equal(isDailyLimit(new LlmCallError('down', { status: 503 })), false);
  });
});
