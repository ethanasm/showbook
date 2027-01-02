/**
 * Ticket import by email forwarding, end to end against Postgres: the inbound
 * pipeline (`processInboundEmail`, with the Groq and PDF steps injected) and
 * the `emailForwarding` router the settings screens call.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/api exec node --import tsx --test \
 *     src/__tests__/email-forwarding.integration.test.ts
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';
import { and, eq, like } from 'drizzle-orm';
import {
  announcements,
  db,
  emailForwardingAddresses,
  emailImports,
  performances,
  shows,
  users,
  type EmailImportTicket,
} from '@showbook/db';
import type { UpdateAnswer } from '../inbound-email/update';
import { processInboundEmail, type InboundDeps } from '../inbound-email/process';
import { InboundRetryError } from '../inbound-email/extract';
import { LlmCallError, LlmParseError, LlmValidationError } from '../llm-call';
import { ticketToShowInput } from '../routers/email-forwarding';
import {
  callerFor,
  cleanupByPrefix,
  createTestUser,
  createTestVenue,
  fakeUuid,
} from './_test-helpers';

const PREFIX = 'ef670001';
const DOMAIN = 'in.example.test';
const VENUE = fakeUuid(PREFIX, 'venue');
const VENUE_NAME = `${PREFIX} Hall`;

const user = (name: string) => `${PREFIX}-${name}`;

const TICKET: EmailImportTicket = {
  headliner: `${PREFIX} Radiohead`,
  production_name: null,
  venue_name: VENUE_NAME,
  venue_city: 'NYC',
  venue_state: 'NY',
  date: '2022-07-04',
  seat: null,
  price: null,
  ticket_count: null,
  kind_hint: 'concert',
  confidence: 'high',
};

const TICKET_BODY = [
  'Your order confirmation. You have 2 tickets for the show.',
  'Sat, Aug 16, 2025. Doors open 7pm. Venue: Example Arena.',
  'Section 104, Row 5, Seat 3. Total $95.00',
].join('\n');

const NO_UPDATE: UpdateAnswer = {
  kind: 'none', headliner: null, production_name: null, venue_name: null, venue_city: null, date: null, time: null,
  program: null, code: null, opens_date: null, opens_time: null, closes_date: null, closes_time: null, time_zone: null,
  link: null, change: null, new_date: null, new_time: null, new_venue: null, refund_by_date: null, refund_by_time: null,
  instructions: null, doors_time: null, entrance: null, confidence: 'high',
};

let messageSeq = 0;

function message(opts: {
  from?: string;
  subject?: string;
  body?: string;
  date?: string | null;
  messageId?: string | null;
  pdf?: boolean;
  html?: string;
}): Uint8Array {
  messageSeq += 1;
  const headers = [
    `From: ${opts.from ?? 'Ticketmaster <orders@ticketmaster.test>'}`,
    'To: someone@example.test',
    `Subject: ${opts.subject ?? 'Your order confirmation'}`,
  ];
  if (opts.date !== null) headers.push(`Date: ${opts.date ?? 'Tue, 04 Mar 2025 10:12:00 +0000'}`);
  if (opts.messageId !== null) {
    headers.push(`Message-ID: ${opts.messageId ?? `<${PREFIX}-${messageSeq}@example.test>`}`);
  }
  headers.push('MIME-Version: 1.0');
  const body = opts.body ?? TICKET_BODY;
  const lines = opts.pdf
    ? [
        ...headers,
        'Content-Type: multipart/mixed; boundary="b"',
        '',
        '--b',
        'Content-Type: text/plain; charset=utf-8',
        '',
        body,
        '--b',
        'Content-Type: application/pdf; name="tickets.pdf"',
        'Content-Transfer-Encoding: base64',
        'Content-Disposition: attachment; filename="tickets.pdf"',
        '',
        Buffer.from('%PDF-1.4 fake').toString('base64'),
        '--b--',
        '',
      ]
    : opts.html
      ? [
          ...headers, 'Content-Type: multipart/alternative; boundary="b"', '',
          ...(opts.body ? ['--b', 'Content-Type: text/plain; charset=utf-8', '', opts.body] : []),
          '--b', 'Content-Type: text/html; charset=utf-8', '', opts.html, '--b--', '',
        ]
      : [...headers, 'Content-Type: text/plain; charset=utf-8', '', body];
  return new TextEncoder().encode(lines.join('\r\n'));
}

interface Calls {
  email: Array<{ subject: string; body: string; from: string; date?: string }>;
  pdfText: string[];
  pdfBytes: number;
  updates: number;
}

/** Extraction steps that never reach Groq, recording what they were given. */
function fakeDeps(
  overrides: {
    email?: EmailImportTicket | null | Error;
    pdf?: EmailImportTicket | null | Error;
    pdfText?: string | Error;
    update?: Partial<UpdateAnswer> | Error;
    now?: Date;
  } = {},
): { deps: InboundDeps; calls: Calls } {
  const calls: Calls = { email: [], pdfText: [], pdfBytes: 0, updates: 0 };
  const give = <T,>(value: T | Error): T => {
    if (value instanceof Error) throw value;
    return value;
  };
  const deps: InboundDeps = {
    extractFromEmail: async (subject, body, from, date) => {
      calls.email.push({ subject, body, from, date });
      return give('email' in overrides ? overrides.email! : { ...TICKET });
    },
    extractUpdate: async () => {
      calls.updates += 1;
      return { ...NO_UPDATE, ...give(overrides.update ?? {}) };
    },
    extractFromPdfText: async (text) => {
      calls.pdfText.push(text);
      return give('pdf' in overrides ? overrides.pdf! : { ...TICKET });
    },
    pdfToText: async (bytes) => {
      calls.pdfBytes += bytes.byteLength;
      return give(overrides.pdfText ?? 'pdf text');
    },
  };
  if (overrides.now) deps.now = () => overrides.now!;
  return { deps, calls };
}

/**
 * Users first: `shows.create` gives shows random ids, so the shared helper
 * (which deletes venues before users) cannot find them by prefix. Deleting
 * the users cascades their shows, imports and addresses.
 */
async function cleanup(): Promise<void> {
  await db.delete(users).where(like(users.id, `${PREFIX}%`));
  await cleanupByPrefix(PREFIX);
}

async function enable(userId: string): Promise<string> {
  await createTestUser(userId);
  const { address } = await callerFor(userId).emailForwarding.enable();
  return address;
}

async function importsOf(userId: string) {
  return db
    .select()
    .from(emailImports)
    .where(eq(emailImports.userId, userId))
    .orderBy(emailImports.receivedAt);
}

describe('email forwarding', () => {
  before(async () => {
    process.env.INBOUND_EMAIL_DOMAIN = DOMAIN;
    process.env.INBOUND_EMAIL_SECRET = 's'.repeat(40);
    delete process.env.INBOUND_EMAIL_ADDRESS_MODE;
    delete process.env.INBOUND_EMAIL_MAILBOX;
    delete process.env.SHOWBOOK_INBOUND_EMAILS_PER_DAY;
    await cleanup();
    await createTestVenue({
      id: VENUE,
      name: VENUE_NAME,
      city: 'NYC',
      latitude: 40.7,
      longitude: -74,
      stateRegion: 'NY',
    });
  });

  after(async () => {
    await cleanup();
    delete process.env.INBOUND_EMAIL_DOMAIN;
    delete process.env.INBOUND_EMAIL_SECRET;
    delete process.env.SHOWBOOK_INBOUND_EMAILS_PER_DAY;
  });

  describe('inbound pipeline', () => {
    it('drops mail for an address nobody has, without calling Groq', async () => {
      const { deps, calls } = fakeDeps();
      for (const recipient of [
        `tickets+abcdefghijklmnopqrstuvwx@${DOMAIN}`,
        `tickets@${DOMAIN}`,
        'tickets+abcdefghijklmnopqrstuvwx@elsewhere.test',
      ]) {
        const result = await processInboundEmail({ recipient, raw: message({}) }, deps);
        assert.deepEqual(result, { outcome: 'unknown_recipient' });
      }
      assert.equal(calls.email.length, 0);
    });

    it('drops everything while the feature is not configured', async () => {
      const address = await enable(user('unconfigured'));
      delete process.env.INBOUND_EMAIL_DOMAIN;
      try {
        const { deps } = fakeDeps();
        const result = await processInboundEmail({ recipient: address, raw: message({}) }, deps);
        assert.deepEqual(result, { outcome: 'unknown_recipient' });
      } finally {
        process.env.INBOUND_EMAIL_DOMAIN = DOMAIN;
      }
    });

    it('bounces a ticket while the account has to subscribe, and takes it after', async () => {
      const userId = user('locked');
      const address = await enable(userId);
      const { deps, calls } = fakeDeps();
      const raw = message({});
      process.env.BILLING_MODE = 'test';
      try {
        const bounced = await processInboundEmail({ recipient: address, raw }, deps);
        assert.equal(bounced.outcome, 'subscription_required');
        assert.match(bounced.reject ?? '', /needs a subscription/);
        assert.equal(calls.email.length, 0);
        assert.equal((await importsOf(userId)).length, 0);

        await callerFor(userId).subscription.testSubscribe({ period: 'monthly', store: 'stripe' });
        const taken = await processInboundEmail({ recipient: address, raw }, deps);
        assert.deepEqual(taken, { outcome: 'pending' });
      } finally {
        delete process.env.BILLING_MODE;
      }
    });

    it('stores a ticket as pending, keeping only the structured result', async () => {
      const userId = user('ticket');
      const address = await enable(userId);
      const { deps, calls } = fakeDeps({ email: { ...TICKET, date: '2019-07-04' } });

      const raw = message({ subject: 'Your order confirmation SECRET-SUBJECT' });
      const result = await processInboundEmail({ recipient: address, raw }, deps);
      assert.deepEqual(result, { outcome: 'pending' });
      assert.equal(calls.email.length, 1);
      assert.equal(calls.email[0]!.from, 'Ticketmaster <orders@ticketmaster.test>');
      assert.ok(calls.email[0]!.date);

      const rows = await importsOf(userId);
      assert.equal(rows.length, 1);
      assert.equal(rows[0]!.status, 'pending');
      // Sent in March 2025, so a July 2019 extraction is a slipped year.
      assert.equal(rows[0]!.ticket?.date, '2025-07-04');
      assert.equal(rows[0]!.confirmation, null);
      assert.match(rows[0]!.messageKey, /^[0-9a-f]{64}:[0-9a-f]{64}$/);
      // Nothing from the message itself is kept.
      assert.ok(!JSON.stringify(rows[0]).includes('SECRET-SUBJECT'));
      assert.ok(!JSON.stringify(rows[0]).includes('ticketmaster.test'));

      // A redelivery of the same message costs no second Groq call.
      const again = await processInboundEmail({ recipient: address, raw }, deps);
      assert.deepEqual(again, { outcome: 'duplicate' });
      assert.equal(calls.email.length, 1);
      assert.equal((await importsOf(userId)).length, 1);
    });

    it('dedups a message with no Message-ID by its bytes', async () => {
      const userId = user('nomid');
      const address = await enable(userId);
      const { deps } = fakeDeps();
      const raw = message({ messageId: null });
      assert.equal((await processInboundEmail({ recipient: address, raw }, deps)).outcome, 'pending');
      assert.equal((await processInboundEmail({ recipient: address, raw }, deps)).outcome, 'duplicate');
    });

    it('unwraps a hand-forwarded message and leaves the year alone', async () => {
      const userId = user('forwarded');
      const address = await enable(userId);
      const { deps, calls } = fakeDeps({ email: { ...TICKET, date: '2019-07-04' } });
      const raw = message({
        from: 'Me <me@example.test>',
        subject: 'Fwd: Your order confirmation',
        date: 'Sat, 12 Dec 2026 09:00:00 +0000',
        body: [
          'old one for the archive',
          '',
          '---------- Forwarded message ---------',
          'From: Ticketmaster <orders@ticketmaster.test>',
          'Subject: Your order confirmation',
          'To: <me@example.test>',
          '',
          TICKET_BODY,
        ].join('\n'),
      });
      assert.equal((await processInboundEmail({ recipient: address, raw }, deps)).outcome, 'pending');
      assert.deepEqual(calls.email[0], {
        subject: 'Your order confirmation',
        body: TICKET_BODY,
        from: 'Ticketmaster <orders@ticketmaster.test>',
        // The forward block had no date, and the forward's own date says
        // nothing about when the ticket was bought.
        date: undefined,
      });
      const [row] = await importsOf(userId);
      assert.equal(row!.ticket?.date, '2019-07-04');
    });

    it('records non-ticket mail without calling Groq', async () => {
      const userId = user('noise');
      const address = await enable(userId);
      const { deps, calls } = fakeDeps();
      const raw = message({
        from: 'Friend <friend@example.test>',
        subject: 'lunch?',
        body: 'Are you around on Thursday',
      });
      assert.deepEqual(await processInboundEmail({ recipient: address, raw }, deps), {
        outcome: 'not_ticket',
      });
      assert.equal(calls.email.length, 0);
      const [row] = await importsOf(userId);
      assert.equal(row!.status, 'not_ticket');
      assert.equal(row!.ticket, null);
    });

    it('records mail Groq finds no ticket in, or is unsure about', async () => {
      const userId = user('unsure');
      const address = await enable(userId);
      const none = fakeDeps({ email: null });
      assert.equal(
        (await processInboundEmail({ recipient: address, raw: message({}) }, none.deps)).outcome,
        'not_ticket',
      );
      const low = fakeDeps({ email: { ...TICKET, confidence: 'low' } });
      assert.equal(
        (await processInboundEmail({ recipient: address, raw: message({}) }, low.deps)).outcome,
        'not_ticket',
      );
      assert.deepEqual(
        (await importsOf(userId)).map((r) => [r.status, r.ticket]),
        [
          ['not_ticket', null],
          ['not_ticket', null],
        ],
      );
    });

    it('reads a PDF attachment when the body is not ticket-shaped', async () => {
      const userId = user('pdfonly');
      const address = await enable(userId);
      const { deps, calls } = fakeDeps();
      const raw = message({
        from: 'Friend <friend@example.test>',
        subject: 'for you',
        body: 'see attached',
        pdf: true,
      });
      assert.equal((await processInboundEmail({ recipient: address, raw }, deps)).outcome, 'pending');
      assert.equal(calls.email.length, 0);
      assert.deepEqual(calls.pdfText, ['pdf text']);
      assert.equal(calls.pdfBytes, '%PDF-1.4 fake'.length);
    });

    it('falls back to the PDF when the body yields nothing', async () => {
      const userId = user('pdffallback');
      const address = await enable(userId);
      const { deps, calls } = fakeDeps({ email: null });
      const result = await processInboundEmail({ recipient: address, raw: message({ pdf: true }) }, deps);
      assert.equal(result.outcome, 'pending');
      assert.equal(calls.email.length, 1);
      assert.equal(calls.pdfText.length, 1);
    });

    it('treats an unreadable, empty or unextractable PDF as no ticket', async () => {
      const userId = user('pdfbad');
      const address = await enable(userId);
      const variants = [
        fakeDeps({ email: null, pdfText: new Error('bad pdf') }),
        fakeDeps({ email: null, pdfText: '' }),
        fakeDeps({ email: null, pdf: new LlmValidationError('not a ticket shape') }),
        fakeDeps({ email: null, pdf: null }),
      ];
      for (const { deps } of variants) {
        const result = await processInboundEmail({ recipient: address, raw: message({ pdf: true }) }, deps);
        assert.equal(result.outcome, 'not_ticket');
      }
      assert.equal(variants[1]!.calls.pdfText.length, 0);
    });

    it('reads the PDF when the model’s answer about the body is unusable', async () => {
      const userId = user('unreadable');
      const address = await enable(userId);
      const { deps, calls } = fakeDeps({ email: new LlmParseError('Failed to parse: {"headl') });
      const withPdf = await processInboundEmail({ recipient: address, raw: message({ pdf: true }) }, deps);
      assert.equal(withPdf.outcome, 'pending');
      assert.equal(calls.pdfText.length, 1);
      // With no attachment to fall back on, it is simply not a ticket.
      const bodyOnly = await processInboundEmail({ recipient: address, raw: message({}) }, deps);
      assert.equal(bodyOnly.outcome, 'not_ticket');
    });

    it('asks the sender to retry when Groq is down, and keeps one row until it is read', async () => {
      const userId = user('outage');
      const address = await enable(userId);
      const outages = [
        new LlmCallError('Groq call failed', { status: 503 }),
        new LlmCallError('Groq call failed', { status: 429 }),
        new LlmCallError('Groq call failed', new TypeError('fetch failed')),
      ];
      const raw = message({});
      for (const outage of outages) {
        await assert.rejects(
          processInboundEmail({ recipient: address, raw }, fakeDeps({ email: outage }).deps),
          InboundRetryError,
        );
      }
      // The PDF step failing the same way is the whole message's problem too.
      const pdfRaw = message({ pdf: true });
      await assert.rejects(
        processInboundEmail({ recipient: address, raw: pdfRaw }, fakeDeps({ email: null, pdf: outages[0] }).deps),
        InboundRetryError,
      );
      const waiting = await importsOf(userId);
      assert.deepEqual(waiting.map((row) => [row.status, row.resolvedAt]), [['failed', null], ['failed', null]]);
      const api = callerFor(userId).emailForwarding;
      assert.equal((await api.pending()).unread.length, 2);
      // Counted apart: an older app can't show one.
      assert.deepEqual(await api.pendingCount(), { count: 0, unread: 2 });
      assert.deepEqual(await api.unread({ id: waiting[0]!.id }), { state: 'waiting', receivedAt: waiting[0]!.receivedAt, address });

      // So the redelivery is a first attempt, not a duplicate.
      const retry = await processInboundEmail({ recipient: address, raw }, fakeDeps().deps);
      assert.equal(retry.outcome, 'pending');
      const pdfRetry = await processInboundEmail(
        { recipient: address, raw: pdfRaw },
        fakeDeps({ email: null, pdf: { ...TICKET, headliner: `${PREFIX} Wilco` } }).deps,
      );
      assert.equal(pdfRetry.outcome, 'pending');
      const after = await importsOf(userId);
      assert.deepEqual(after.map((row) => [row.id, row.status]), waiting.map((row) => [row.id, 'pending']));
      assert.equal((await api.unread({ id: waiting[0]!.id })).state, 'ticket');
      assert.equal((await processInboundEmail({ recipient: address, raw }, fakeDeps().deps)).outcome, 'duplicate');
      assert.equal((await api.pending()).unread.length, 0);
    });

    it('finds an unread email again when it is forwarded by hand, within the daily cap', async () => {
      const userId = user('again');
      const address = await enable(userId);
      const api = callerFor(userId).emailForwarding;
      const down = new LlmCallError('Groq call failed', { status: 503 });
      const send = (deps: InboundDeps, more: Parameters<typeof message>[0] = {}) =>
        processInboundEmail({ recipient: address, raw: message(more) }, deps);
      process.env.SHOWBOOK_INBOUND_EMAILS_PER_DAY = '1';
      try {
        // Another Message-ID each time, as a mail app gives a forward.
        await assert.rejects(send(fakeDeps({ email: down }).deps), InboundRetryError);
        await assert.rejects(send(fakeDeps({ email: down }).deps), InboundRetryError);
        const [row] = await importsOf(userId);
        assert.equal((await importsOf(userId)).length, 1);
        assert.equal((await send(fakeDeps().deps, { body: `${TICKET_BODY} And another.` })).outcome, 'daily_limit');
        const results = await Promise.all([send(fakeDeps().deps), send(fakeDeps().deps)]);
        assert.ok(results.some((result) => result.outcome === 'pending'));
        assert.deepEqual((await importsOf(userId)).map((r) => [r.id, r.status]), [[row!.id, 'pending']]);
      } finally {
        delete process.env.SHOWBOOK_INBOUND_EMAILS_PER_DAY;
      }
      const mail = { body: `${TICKET_BODY} Later.` };
      await assert.rejects(send(fakeDeps({ email: down }).deps, mail), InboundRetryError);
      const [unread] = (await api.pending()).unread;
      await createTestUser(user('stranger'));
      const stranger = callerFor(user('stranger'));
      await assert.rejects(stranger.emailForwarding.unread({ id: unread!.id }), { code: 'NOT_FOUND' });
      assert.deepEqual(await api.dismiss({ ids: [unread!.id] }), { dismissed: 1 });
      assert.equal((await api.unread({ id: unread!.id })).state, 'closed');
      // Sent again, it is wanted after all.
      await assert.rejects(send(fakeDeps({ email: down }).deps, mail), InboundRetryError);
      assert.equal((await api.pending()).unread.length, 1);
      assert.notEqual((await send(fakeDeps().deps, mail)).outcome, 'duplicate');
    });

    /** What a mail app sends when someone presses Forward: its own headers, the original's in its own way. */
    const byHand = (when = 'Tue, Mar 4, 2025 at 5:12 AM') =>
      message({
        from: 'Fan <fan@example.test>',
        subject: 'Fwd: Your order confirmation',
        date: 'Wed, 05 Mar 2025 18:40:09 -0500',
        body: [
          'for the shows app', '', '---------- Forwarded message ---------', 'From: *Ticketmaster* <orders@ticketmaster.test>',
          `Date: ${when}`, 'Subject: Your order confirmation', 'To: <fan@example.test>', '', '',
          TICKET_BODY.replace('Your order confirmation.', '[image: Logo]\n*Your order confirmation.*').replace('Example Arena.', 'Example Arena\n<https://tm.test/v?x=1>.'),
        ].join('\r\n'),
      });
    const DOWN = new LlmCallError('Groq call failed', { status: 503 });
    const original = () => message({ date: 'Tue, 04 Mar 2025 10:12:34 +0000' });

    for (const done of ['import', 'dismiss'] as const) {
      it(`knows a hand forward of an unread email, and the original again after the person chose to ${done}`, async () => {
        const userId = user(`byhand-${done}`);
        const recipient = await enable(userId);
        const api = callerFor(userId).emailForwarding;
        const first = original();
        await assert.rejects(processInboundEmail({ recipient, raw: first }, fakeDeps({ email: DOWN }).deps), InboundRetryError);
        assert.equal((await processInboundEmail({ recipient, raw: byHand() }, fakeDeps().deps)).outcome, 'pending');
        const rows = await importsOf(userId);
        assert.deepEqual(rows.map((row) => row.status), ['pending']);
        const ids = [rows[0]!.id];
        if (done === 'import') assert.equal((await api.importTickets({ ids })).imported, 1);
        else await api.dismiss({ ids });
        // The mail server tries the original again.
        const late = fakeDeps();
        assert.equal((await processInboundEmail({ recipient, raw: first }, late.deps)).outcome, 'duplicate');
        assert.equal(late.calls.email.length, 0);
        assert.equal((await importsOf(userId)).length, 1);
        // The person sending it once more is not the mail server.
        assert.equal((await processInboundEmail({ recipient, raw: byHand() }, fakeDeps().deps)).outcome, 'pending');
      });
    }

    it('knows a hand forward of a designed email', async () => {
      const userId = user('html');
      const recipient = await enable(userId);
      const html =
        '<div>&zwnj;&nbsp;&#847;</div><h1>You&#39;re going &mdash; <b>2</b>&nbsp;tickets</h1>' +
        '<p>Your order confirmation for Beyonc&eacute;. Venue: Example&rsquo;s Arena, Sat, Aug 16, 2025.</p>' +
        '<td>Section 104</td><td>Row 5</td><td>Seat 3</td><p>Total $95.00</p><p>&copy; 2025 Tickets &amp; Co</p>';
      const first = message({ html });
      const said =
        'You\'re going — *2* tickets\r\n\r\nYour order confirmation for Beyoncé. Venue: Example’s Arena, Sat, Aug 16,\r\n2025.\r\nSection 104 Row 5 Seat 3\r\n\r\nTotal $95.00\r\n\r\n© 2025 Tickets & Co';
      const block = (text: string, nl: string) =>
        ['---------- Forwarded message ---------', 'From: Ticketmaster <orders@ticketmaster.test>', 'Date: Tue, Mar 4, 2025 at 5:12 AM', 'Subject: Your order confirmation', 'To: <fan@example.test>', '', text].join(nl);
      const forward = message({
        from: 'Fan <fan@example.test>', subject: 'Fwd: Your order confirmation',
        body: block(said, '\r\n'), html: block(html, '<br>').replace('<orders@ticketmaster.test>', '&lt;orders@ticketmaster.test&gt;'),
      });
      await assert.rejects(processInboundEmail({ recipient, raw: first }, fakeDeps({ email: DOWN }).deps), InboundRetryError);
      assert.equal((await processInboundEmail({ recipient, raw: forward }, fakeDeps().deps)).outcome, 'pending');
      assert.deepEqual((await importsOf(userId)).map((row) => row.status), ['pending']);
      assert.equal((await processInboundEmail({ recipient, raw: first }, fakeDeps().deps)).outcome, 'duplicate');
    });

    it('keeps a new forward when its old entry is dismissed while it is read', async () => {
      const userId = user('dismiss-mid');
      const recipient = await enable(userId);
      const api = callerFor(userId).emailForwarding;
      await assert.rejects(processInboundEmail({ recipient, raw: original() }, fakeDeps({ email: DOWN }).deps), InboundRetryError);
      const ids = [(await api.pending()).unread[0]!.id];
      const deps: InboundDeps = {
        ...fakeDeps().deps,
        extractFromEmail: async () => {
          await api.dismiss({ ids });
          return { ...TICKET };
        },
      };
      assert.equal((await processInboundEmail({ recipient, raw: byHand() }, deps)).outcome, 'pending');
      assert.equal((await api.pending()).tickets.length, 1);
    });

    it('lists an email again that failed long ago and fails today', async () => {
      const userId = user('old');
      const recipient = await enable(userId);
      const api = callerFor(userId).emailForwarding;
      const fail = (raw: Uint8Array) => assert.rejects(processInboundEmail({ recipient, raw }, fakeDeps({ email: DOWN }).deps), InboundRetryError);
      await fail(original());
      await db.update(emailImports).set({ receivedAt: new Date(Date.now() - 40 * 86_400_000) }).where(eq(emailImports.userId, userId));
      assert.equal((await api.pending()).unread.length, 0);
      await fail(byHand());
      assert.equal((await api.pending()).unread.length, 1);
      assert.equal((await importsOf(userId)).length, 1);
    });

    it('leaves a dismissed unread email alone when the mail server tries again', async () => {
      const userId = user('dismissed');
      const recipient = await enable(userId);
      const api = callerFor(userId).emailForwarding;
      const raw = original();
      const fail = (mail: Uint8Array) => assert.rejects(processInboundEmail({ recipient, raw: mail }, fakeDeps({ email: DOWN }).deps), InboundRetryError);
      await fail(raw);
      await api.dismiss({ ids: [(await api.pending()).unread[0]!.id] });
      assert.equal((await processInboundEmail({ recipient, raw }, fakeDeps({ email: DOWN }).deps)).outcome, 'duplicate');
      assert.equal((await api.pending()).unread.length, 0);
      await fail(byHand());
      assert.equal((await api.pending()).unread.length, 1);
    });

    it('keeps one row when a copy is read while another one fails, whichever ends first', async () => {
      for (const readFirst of [true, false]) {
        const userId = user(`race-${readFirst}`);
        const recipient = await enable(userId);
        let release = () => {};
        const gate = new Promise<void>((resolve) => { release = resolve; });
        let started = () => {};
        const waiting = new Promise<void>((resolve) => { started = resolve; });
        const slow = (fails: boolean): InboundDeps => ({
          ...fakeDeps().deps,
          extractFromEmail: async () => {
            started();
            await gate;
            if (fails) throw DOWN;
            return { ...TICKET };
          },
        });
        const first = original();
        const late = processInboundEmail({ recipient, raw: first }, slow(readFirst)).catch((err: unknown) => err);
        await waiting;
        const quick = processInboundEmail({ recipient, raw: byHand() }, fakeDeps(readFirst ? {} : { email: DOWN }).deps).catch((err: unknown) => err);
        await quick;
        release();
        await late;
        assert.deepEqual((await importsOf(userId)).map((row) => row.status), ['pending']);
        assert.equal((await processInboundEmail({ recipient, raw: first }, fakeDeps().deps)).outcome, 'duplicate');
      }
    });

    it('keeps the key short however often an unread email is sent, and hides failures from before the page', async () => {
      const userId = user('many');
      const recipient = await enable(userId);
      await db.insert(emailImports).values({ userId, messageKey: 'a'.repeat(64), status: 'failed' });
      const api = callerFor(userId).emailForwarding;
      assert.equal((await api.pending()).unread.length, 0);
      for (let i = 0; i < 24; i++) await processInboundEmail({ recipient, raw: byHand() }, fakeDeps({ email: new Error('refused') }).deps);
      const rows = await importsOf(userId);
      assert.equal(rows.length, 2);
      assert.ok(Math.max(...rows.map((row) => row.messageKey.length)) < 1400);
      assert.deepEqual(await api.pendingCount(), { count: 0, unread: 1 });
    });

    it('bounces when the deployment-wide LLM budget is spent', async () => {
      const userId = user('globalbudget');
      const address = await enable(userId);
      // How `withLlmRetry` reports the global gate: wrapped, not bare.
      const spent = new LlmCallError(
        'LLM daily budget exhausted',
        new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'Daily AI budget exhausted' }),
      );
      const result = await processInboundEmail(
        { recipient: address, raw: message({}) },
        fakeDeps({ email: spent }).deps,
      );
      assert.equal(result.outcome, 'llm_limit');
      assert.match(result.reject ?? '', /daily limit/);
      assert.equal((await importsOf(userId)).length, 0);
    });

    it('folds a second email about the same show into the pending one', async () => {
      const userId = user('merge');
      const address = await enable(userId);
      const first = fakeDeps({ email: { ...TICKET, date: '2025-07-04', seat: 'GA' } });
      assert.equal(
        (await processInboundEmail({ recipient: address, raw: message({}) }, first.deps)).outcome,
        'pending',
      );
      const second = fakeDeps({
        email: { ...TICKET, date: '2025-07-04', seat: 'Section 104', price: '95.00', ticket_count: 2 },
      });
      assert.equal(
        (await processInboundEmail({ recipient: address, raw: message({}) }, second.deps)).outcome,
        'merged',
      );
      const other = fakeDeps({ email: { ...TICKET, headliner: `${PREFIX} Wilco`, date: '2025-07-04' } });
      assert.equal(
        (await processInboundEmail({ recipient: address, raw: message({}) }, other.deps)).outcome,
        'pending',
      );

      const rows = await importsOf(userId);
      assert.deepEqual(rows.map((r) => r.status).sort(), ['merged', 'pending', 'pending']);
      const merged = rows.find((r) => r.ticket?.headliner === TICKET.headliner);
      assert.equal(merged?.ticket?.seat, 'GA');
      assert.equal(merged?.ticket?.price, '95.00');
      assert.equal(merged?.ticket?.ticket_count, 2);
      assert.equal(rows.find((r) => r.status === 'merged')?.ticket, null);
    });

    it('catches Gmail’s forwarding confirmation and keeps only the newest', async () => {
      const userId = user('confirm');
      const address = await enable(userId);
      const { deps, calls } = fakeDeps();
      const confirmation = (code: string) =>
        message({
          from: 'Gmail Team <forwarding-noreply@google.com>',
          subject: `(#${code}) Gmail Forwarding Confirmation - Receive Mail from someone@gmail.test`,
          body: [
            'someone@gmail.test has requested to automatically forward mail to your email address.',
            `Confirmation code: ${code}`,
            `https://mail-settings.google.com/mail/vf-${code}-abc`,
          ].join('\n'),
        });

      assert.deepEqual(await processInboundEmail({ recipient: address, raw: confirmation('111111111') }, deps), {
        outcome: 'confirmation',
      });
      assert.deepEqual(await processInboundEmail({ recipient: address, raw: confirmation('222222222') }, deps), {
        outcome: 'confirmation',
      });
      assert.equal(calls.email.length, 0);

      const rows = await importsOf(userId);
      assert.deepEqual(
        rows.map((r) => [r.status, r.confirmation?.code ?? null]),
        [
          ['confirmation_done', null],
          ['confirmation', '222222222'],
        ],
      );
      assert.deepEqual(rows[1]!.confirmation, {
        code: '222222222',
        url: 'https://mail-settings.google.com/mail/vf-222222222-abc',
        requester: 'someone@gmail.test',
      });

      const pending = await callerFor(userId).emailForwarding.pending();
      assert.equal(pending.confirmation?.code, '222222222');
      assert.deepEqual(await callerFor(userId).emailForwarding.pendingCount(), { count: 1, unread: 0 });
      assert.deepEqual(
        await callerFor(userId).emailForwarding.dismissConfirmation({ id: pending.confirmation!.id }),
        { dismissed: true },
      );
      assert.deepEqual(
        await callerFor(userId).emailForwarding.dismissConfirmation({ id: pending.confirmation!.id }),
        { dismissed: false },
      );
      assert.equal((await callerFor(userId).emailForwarding.pending()).confirmation, null);
      assert.deepEqual(await callerFor(userId).emailForwarding.pendingCount(), { count: 0, unread: 0 });
    });

    it('keeps one confirmation when the same one is delivered twice at once', async () => {
      const userId = user('confirmrace');
      const address = await enable(userId);
      const raw = message({
        from: 'Gmail Team <forwarding-noreply@google.com>',
        subject: '(#333333333) Gmail Forwarding Confirmation - Receive Mail from someone@gmail.test',
        body: 'Confirmation code: 333333333\nhttps://mail-settings.google.com/mail/vf-333333333-abc',
      });
      const results = await Promise.all(
        [1, 2, 3].map(() => processInboundEmail({ recipient: address, raw }, fakeDeps().deps)),
      );
      assert.deepEqual(results.map((r) => r.outcome).sort(), ['confirmation', 'duplicate', 'duplicate']);
      // The losers of the race must not retire the one that was stored.
      const rows = await importsOf(userId);
      assert.deepEqual(rows.map((r) => [r.status, r.confirmation?.code ?? null]), [
        ['confirmation', '333333333'],
      ]);
    });

    it('stops showing a confirmation after a week', async () => {
      const userId = user('oldconfirm');
      await enable(userId);
      await db.insert(emailImports).values({
        userId,
        messageKey: 'old-confirmation',
        status: 'confirmation',
        confirmation: { code: '1', url: null, requester: null },
        receivedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
      });
      assert.equal((await callerFor(userId).emailForwarding.pending()).confirmation, null);
      assert.deepEqual(await callerFor(userId).emailForwarding.pendingCount(), { count: 0, unread: 0 });
    });

    it('bounces mail past the daily cap, and counts by UTC day', async () => {
      const userId = user('cap');
      const address = await enable(userId);
      process.env.SHOWBOOK_INBOUND_EMAILS_PER_DAY = '2';
      try {
        const day1 = new Date('2026-03-01T12:00:00Z');
        const { deps, calls } = fakeDeps({ now: day1 });
        for (let i = 0; i < 2; i++) {
          const result = await processInboundEmail({ recipient: address, raw: message({}) }, deps);
          assert.notEqual(result.outcome, 'daily_limit');
        }
        const over = await processInboundEmail({ recipient: address, raw: message({}) }, deps);
        assert.equal(over.outcome, 'daily_limit');
        assert.match(over.reject ?? '', /daily limit/);
        assert.equal(calls.email.length, 2);
        assert.equal((await importsOf(userId)).length, 2);

        const day2 = fakeDeps({ now: new Date('2026-03-02T00:00:01Z') });
        const next = await processInboundEmail({ recipient: address, raw: message({}) }, day2.deps);
        assert.notEqual(next.outcome, 'daily_limit');
      } finally {
        delete process.env.SHOWBOOK_INBOUND_EMAILS_PER_DAY;
      }
    });

    it('holds the daily cap against messages that arrive together', async () => {
      const userId = user('capburst');
      const address = await enable(userId);
      process.env.SHOWBOOK_INBOUND_EMAILS_PER_DAY = '2';
      try {
        // Slow extraction: every message is past the count before any row exists.
        let extractions = 0;
        const slow: InboundDeps = {
          extractFromEmail: async () => {
            extractions += 1;
            await new Promise((resolve) => setTimeout(resolve, 150));
            return { ...TICKET, headliner: `${PREFIX} Burst ${extractions}` };
          },
        };
        const results = await Promise.all(
          Array.from({ length: 6 }, (_, i) =>
            processInboundEmail({ recipient: address, raw: message({ body: `${TICKET_BODY} Order ${i}.` }) }, slow),
          ),
        );
        const limited = results.filter((r) => r.outcome === 'daily_limit');
        assert.equal(limited.length, 4);
        assert.ok(limited.every((r) => /daily limit/.test(r.reject ?? '')));
        assert.equal(extractions, 2);
        assert.equal((await importsOf(userId)).length, 2);

        // The slots are given back: nothing is left counted as in flight.
        process.env.SHOWBOOK_INBOUND_EMAILS_PER_DAY = '3';
        const next = await processInboundEmail({ recipient: address, raw: message({}) }, slow);
        assert.equal(next.outcome, 'pending');
      } finally {
        delete process.env.SHOWBOOK_INBOUND_EMAILS_PER_DAY;
      }
    });

    it('bounces without a row when the user is out of LLM budget', async () => {
      const userId = user('budget');
      const address = await enable(userId);
      const limit = new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'Daily limit reached' });

      const raw = message({});
      const body = await processInboundEmail({ recipient: address, raw }, fakeDeps({ email: limit }).deps);
      assert.equal(body.outcome, 'llm_limit');
      assert.match(body.reject ?? '', /daily limit/);
      const pdf = await processInboundEmail(
        { recipient: address, raw: message({ pdf: true }) },
        fakeDeps({ email: null, pdf: limit }).deps,
      );
      assert.equal(pdf.outcome, 'llm_limit');
      assert.equal((await importsOf(userId)).length, 0);

      // So the same message forwarded again tomorrow is looked at.
      const retry = await processInboundEmail({ recipient: address, raw }, fakeDeps().deps);
      assert.equal(retry.outcome, 'pending');
    });

    it('keeps one row for a message the model refuses, and reads it when it is sent again', async () => {
      const userId = user('failed');
      const address = await enable(userId);
      const raw = message({});
      const { deps } = fakeDeps({ email: new Error('groq exploded') });
      assert.deepEqual(await processInboundEmail({ recipient: address, raw }, deps), { outcome: 'failed' });
      assert.deepEqual(await processInboundEmail({ recipient: address, raw }, deps), { outcome: 'failed' });
      assert.deepEqual((await importsOf(userId)).map((row) => [row.status, row.resolvedAt]), [['failed', null]]);
      assert.equal((await processInboundEmail({ recipient: address, raw }, fakeDeps().deps)).outcome, 'pending');
    });

    it('records a message it cannot parse', async () => {
      const userId = user('unparsable');
      const address = await enable(userId);
      // Headers past the parser's limit.
      const raw = new TextEncoder().encode(`X-Junk: ${'a'.repeat(300 * 1024)}\r\n\r\nbody`);
      const { deps, calls } = fakeDeps();
      assert.deepEqual(await processInboundEmail({ recipient: address, raw }, deps), { outcome: 'failed' });
      assert.equal(calls.email.length, 0);
      assert.equal((await importsOf(userId))[0]!.status, 'failed');
      assert.equal((await callerFor(userId).emailForwarding.pending()).unread.length, 0);
    });
  });

  describe('news about a show, with EMAIL_UPDATES on', () => {
    const artist = `${PREFIX} Wilco`;
    const SALE: Partial<UpdateAnswer> = {
      kind: 'sale', headliner: artist, venue_name: VENUE_NAME, date: '2030-04-17', code: 'SECRET27',
      opens_date: '2030-01-14', opens_time: '10:00', time_zone: 'PT',
    };
    const presale = () =>
      message({
        from: 'Hall <news@hall.test>',
        subject: `${artist} presale`,
        date: 'Fri, 11 Jan 2030 10:00:00 +0000',
        body: `${artist} at ${VENUE_NAME} on April 17. Presale January 14, 10 AM PT. Code SECRET27.`,
      });
    const moved = () =>
      message({
        subject: 'About your tickets',
        date: 'Fri, 11 Jan 2030 10:00:00 +0000',
        body: `${TICKET_BODY}\n${artist} on April 17 at ${VENUE_NAME} has been rescheduled to May 2.`,
      });
    const MOVED: Partial<UpdateAnswer> = {
      kind: 'change', headliner: artist, venue_name: VENUE_NAME, date: '2030-04-17', change: 'date', new_date: '2030-05-02',
    };
    const show = async (userId: string) =>
      (await callerFor(userId).shows.create({
        kind: 'concert', headliner: { name: artist }, venue: { name: VENUE_NAME, city: 'NYC' }, date: '2030-04-17',
      }))!;

    before(() => {
      process.env.EMAIL_UPDATES = 'on';
    });
    after(() => {
      delete process.env.EMAIL_UPDATES;
    });

    it('keeps a presale on the saved show it is for, and changes nothing else', async () => {
      const id = user('news-sale');
      const recipient = await enable(id);
      const saved = await show(id);
      const { deps, calls } = fakeDeps({ update: SALE });
      assert.deepEqual(await processInboundEmail({ recipient, raw: presale() }, deps), { outcome: 'update' });
      assert.deepEqual([calls.updates, calls.email.length], [1, 0]);
      const [row] = await importsOf(id);
      assert.deepEqual([row!.status, row!.showId, row!.ticket], ['update', saved.id, null]);
      assert.ok(row!.update?.kind === 'sale');
      assert.deepEqual([row!.update.code, row!.update.from], ['SECRET27', 'hall.test']);
      assert.deepEqual(row!.update.opens, { date: '2030-01-14', time: '10:00', zone: 'PT' });
      const [after] = await db.select().from(shows).where(eq(shows.id, saved.id));
      assert.deepEqual([after!.state, after!.date], ['watching', '2030-04-17']);
      const listed = await callerFor(id).emailForwarding.pending();
      assert.deepEqual([listed.tickets.length, listed.updates.length], [0, 1]);
      assert.ok(!JSON.stringify(listed).includes('SECRET27'), 'the list must not carry the code');
      assert.equal((await callerFor(id).emailForwarding.pendingCount()).count, 1);
    });

    it('takes a show that moved as a change, never as a ticket for the new day', async () => {
      const id = user('news-moved');
      const recipient = await enable(id);
      const saved = await show(id);
      const { deps, calls } = fakeDeps({ update: MOVED, email: { ...TICKET, headliner: artist, date: '2030-05-02' } });
      assert.equal((await processInboundEmail({ recipient, raw: moved() }, deps)).outcome, 'update');
      assert.equal(calls.email.length, 0);
      const [row] = await importsOf(id);
      assert.ok(row!.update?.kind === 'change' && row!.update.new_date === '2030-05-02');
      assert.equal(row!.showId, saved.id);
    });

    it('does not fall back to a ticket when a change is unclear', async () => {
      const id = user('news-unclear');
      const recipient = await enable(id);
      const ticket = { ...TICKET, headliner: artist, date: '2030-05-02' };
      for (const update of [{ ...MOVED, confidence: 'low' as const }, { ...MOVED, headliner: null }, new LlmParseError('bad json')]) {
        const { deps, calls } = fakeDeps({ update, email: ticket });
        assert.equal((await processInboundEmail({ recipient, raw: moved() }, deps)).outcome, 'not_ticket');
        assert.equal(calls.email.length, 0);
      }
      // No news, says the model, though the text says it moved: a ticket, but for no day.
      const missed = fakeDeps({ email: ticket });
      assert.equal((await processInboundEmail({ recipient, raw: moved() }, missed.deps)).outcome, 'pending');
      assert.equal((await importsOf(id)).find(({ status }) => status === 'pending')!.ticket!.date, null);
      // Forwarded by hand, with the date it was sent lost: the change is kept, its days are not.
      const body = `---------- Forwarded message ---------\nFrom: Hall <news@hall.test>\nSubject: Update\n\n${artist} on April 17 was rescheduled to May 2.`;
      const { deps } = fakeDeps({ update: MOVED, email: ticket });
      const raw = message({ subject: 'Fwd: Update', body });
      assert.equal((await processInboundEmail({ recipient, raw }, deps)).outcome, 'update');
      const row = (await importsOf(id)).find(({ status }) => status === 'update');
      assert.ok(row?.update?.kind === 'change');
      assert.deepEqual([row.update.date, row.update.new_date, row.showId], [null, null, null]);
    });

    it('keeps news about a show that is not saved, on no show', async () => {
      const id = user('news-unsaved');
      const recipient = await enable(id);
      assert.equal((await processInboundEmail({ recipient, raw: presale() }, fakeDeps({ update: SALE }).deps)).outcome, 'update');
      assert.equal((await importsOf(id))[0]!.showId, null);
    });

    it('still finds the ticket when it is no news, in its text or its PDF', async () => {
      const id = user('news-ticket');
      const recipient = await enable(id);
      const sale = message({ subject: 'Your presale order confirmation', pdf: true });
      const ticket = fakeDeps();
      assert.equal((await processInboundEmail({ recipient, raw: sale }, ticket.deps)).outcome, 'pending');
      assert.deepEqual([ticket.calls.updates, ticket.calls.email.length], [1, 1]);

      const nothing = fakeDeps({ email: null, pdf: null, update: new LlmParseError('bad json') });
      const again = message({ subject: 'Your presale order confirmation', pdf: true });
      assert.equal((await processInboundEmail({ recipient, raw: again }, nothing.deps)).outcome, 'not_ticket');
      assert.deepEqual([nothing.calls.updates, nothing.calls.email.length, nothing.calls.pdfText.length], [1, 1, 1]);

      const info = message({ body: `${TICKET_BODY} Clear bags only.` });
      const plain = fakeDeps();
      await processInboundEmail({ recipient, raw: info }, plain.deps);
      assert.deepEqual([plain.calls.updates, plain.calls.email.length], [0, 1]);
    });

    it('reads none of it while it is off', async () => {
      const id = user('news-off');
      const recipient = await enable(id);
      delete process.env.EMAIL_UPDATES;
      try {
        const { deps, calls } = fakeDeps({ update: SALE });
        const raw = message({ subject: 'Presale', body: 'Opens soon.' });
        assert.equal((await processInboundEmail({ recipient, raw }, deps)).outcome, 'not_ticket');
        assert.equal(calls.updates, 0);
      } finally {
        process.env.EMAIL_UPDATES = 'on';
      }
    });
  });

  describe('router', () => {
    it('reports the feature as unavailable when the server has no inbound domain', async () => {
      const userId = user('off');
      await createTestUser(userId);
      delete process.env.INBOUND_EMAIL_DOMAIN;
      try {
        const status = await callerFor(userId).emailForwarding.status();
        assert.equal(status.configured, false);
        assert.equal(status.address, null);
        await assert.rejects(
          callerFor(userId).emailForwarding.enable(),
          (err: unknown) => err instanceof TRPCError && err.code === 'PRECONDITION_FAILED',
        );
        await assert.rejects(
          callerFor(userId).emailForwarding.rotate(),
          (err: unknown) => err instanceof TRPCError && err.code === 'PRECONDITION_FAILED',
        );
      } finally {
        process.env.INBOUND_EMAIL_DOMAIN = DOMAIN;
      }
    });

    it('has no address until the user turns forwarding on', async () => {
      const userId = user('lifecycle');
      await createTestUser(userId);
      const caller = callerFor(userId);

      const before = await caller.emailForwarding.status();
      assert.deepEqual(before, {
        configured: true,
        address: null,
        dailyCap: 25,
        receivedToday: 0,
        lastReceivedAt: null,
        lastStatus: null,
      });
      await assert.rejects(
        caller.emailForwarding.rotate(),
        (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
      );

      const { address } = await caller.emailForwarding.enable();
      assert.match(address, new RegExp(`^tickets\\+[a-z2-7]{24}@${DOMAIN.replaceAll('.', '\\.')}$`));
      // Pressing it twice does not move the address.
      assert.equal((await caller.emailForwarding.enable()).address, address);

      const { deps } = fakeDeps();
      assert.equal(
        (await processInboundEmail({ recipient: address, raw: message({}) }, deps)).outcome,
        'pending',
      );
      const status = await caller.emailForwarding.status();
      assert.equal(status.address, address);
      assert.equal(status.receivedToday, 1);
      assert.equal(status.lastStatus, 'pending');
      assert.ok(status.lastReceivedAt instanceof Date);

      const rotated = await caller.emailForwarding.rotate();
      assert.notEqual(rotated.address, address);
      assert.equal(
        (await processInboundEmail({ recipient: address, raw: message({}) }, deps)).outcome,
        'unknown_recipient',
      );
      assert.equal(
        (await processInboundEmail({ recipient: rotated.address, raw: message({}) }, deps)).outcome,
        'merged',
      );

      assert.deepEqual(await caller.emailForwarding.disable(), { disabled: true });
      assert.equal((await caller.emailForwarding.status()).address, null);
      assert.equal(
        (await processInboundEmail({ recipient: rotated.address, raw: message({}) }, deps)).outcome,
        'unknown_recipient',
      );
      // What was already waiting is still there to review.
      assert.equal((await caller.emailForwarding.pending()).tickets.length, 1);
    });

    it('uses the catch-all address shape when the server is set to it', async () => {
      const userId = user('catchall');
      process.env.INBOUND_EMAIL_ADDRESS_MODE = 'catchall';
      try {
        const address = await enable(userId);
        assert.match(address, /^tix-[a-z2-7]{24}@/);
        const { deps } = fakeDeps();
        assert.equal(
          (await processInboundEmail({ recipient: address, raw: message({}) }, deps)).outcome,
          'pending',
        );
      } finally {
        delete process.env.INBOUND_EMAIL_ADDRESS_MODE;
      }
    });

    it('lists pending tickets, flags ones already added, and imports the chosen ones', async () => {
      const userId = user('review');
      const address = await enable(userId);
      const caller = callerFor(userId);

      await caller.shows.create({
        kind: 'concert',
        headliner: { name: `${PREFIX} Already Seen` },
        venue: { name: VENUE_NAME, city: 'NYC', country: 'US' },
        date: '2021-05-05',
        ticketCount: 1,
      });
      await caller.shows.create({
        kind: 'theatre',
        headliner: { name: `${PREFIX} Some Actor` },
        productionName: `${PREFIX} The Musical`,
        venue: { name: VENUE_NAME, city: 'NYC', country: 'US' },
        date: '2021-06-06',
        ticketCount: 1,
      });

      const tickets: EmailImportTicket[] = [
        { ...TICKET, headliner: `${PREFIX} New Band`, date: '2022-07-04', seat: 'GA', price: '40.00', ticket_count: 2 },
        { ...TICKET, headliner: `${PREFIX} already seen`, date: '2021-05-05' },
        {
          ...TICKET,
          headliner: `${PREFIX} Touring Cast`,
          production_name: `${PREFIX} The Musical`,
          kind_hint: 'theatre',
          date: '2021-06-06',
        },
        { ...TICKET, headliner: `${PREFIX} No Date`, date: null },
        { ...TICKET, headliner: `${PREFIX} Bad Date`, date: 'next friday' },
      ];
      for (const ticket of tickets) {
        const { deps } = fakeDeps({ email: ticket });
        const result = await processInboundEmail(
          { recipient: address, raw: message({ date: null }) },
          deps,
        );
        assert.equal(result.outcome, 'pending');
      }

      // A row `shows.create` will refuse (no headliner) and whose date is
      // not a day: the list must still load, and importing it fails on its
      // own without taking the rest down.
      const [broken] = await db
        .insert(emailImports)
        .values({
          userId,
          messageKey: 'broken-row',
          status: 'pending',
          ticket: { ...TICKET, headliner: '', production_name: `${PREFIX} Broken`, date: '2022-13-45' },
        })
        .returning({ id: emailImports.id });
      // A date the model made up is stored as unknown.
      const stored = await importsOf(userId);
      assert.equal(stored.find((r) => r.ticket?.headliner === `${PREFIX} Bad Date`)?.ticket?.date, null);

      const pending = await caller.emailForwarding.pending();
      assert.equal(pending.confirmation, null);
      const byName = new Map(
        pending.tickets.map((t) => [(t.headliner || 'Broken').replace(`${PREFIX} `, ''), t]),
      );
      assert.equal(byName.size, 6);
      assert.equal(byName.get('Broken')!.duplicate, false);
      assert.equal(byName.get('New Band')!.duplicate, false);
      assert.equal(byName.get('already seen')!.duplicate, true);
      assert.equal(byName.get('Touring Cast')!.duplicate, true);
      assert.equal(byName.get('No Date')!.duplicate, false);
      assert.equal(byName.get('New Band')!.seat, 'GA');
      assert.ok(byName.get('New Band')!.receivedAt instanceof Date);
      assert.deepEqual(await caller.emailForwarding.pendingCount(), { count: 6, unread: 0 });

      // Another user cannot see, import or dismiss these.
      const stranger = user('stranger');
      await createTestUser(stranger);
      const newBandId = byName.get('New Band')!.id;
      assert.deepEqual(await callerFor(stranger).emailForwarding.pending(), {
        tickets: [],
        updates: [],
        unread: [],
        confirmation: null,
      });
      assert.deepEqual(await callerFor(stranger).emailForwarding.importTickets({ ids: [newBandId] }), {
        imported: 0,
        failed: 0,
        missing: 1,
        changed: 0,
        showIds: {},
      });
      assert.deepEqual(await callerFor(stranger).emailForwarding.dismiss({ ids: [newBandId] }), {
        dismissed: 0,
      });

      // A ticket whose email had no date is never saved as today: it stays in
      // the list until the user types one.
      const undatedId = byName.get('No Date')!.id;
      assert.deepEqual(
        await caller.emailForwarding.importTickets({ ids: [undatedId], clientToday: '2026-12-12' }),
        { imported: 0, failed: 1, missing: 0, changed: 0, showIds: {} },
      );
      assert.deepEqual(await caller.emailForwarding.pendingCount(), { count: 6, unread: 0 });
      const dated = await caller.emailForwarding.importTickets({
        ids: [undatedId],
        dates: { [undatedId]: '2027-02-03' },
        clientToday: '2026-12-12',
      });
      const [undatedRow] = await db.select().from(emailImports).where(eq(emailImports.id, undatedId));
      assert.deepEqual(dated, { imported: 1, failed: 0, missing: 0, changed: 0, showIds: { [undatedId]: undatedRow!.showId } });
      const [undatedShow] = await db.select().from(shows).where(eq(shows.id, undatedRow!.showId!));
      assert.equal(undatedShow!.date, '2027-02-03');
      // No seat or price in the email, and still a ticket rather than a
      // watched show the nightly job would delete.
      assert.equal(undatedShow!.state, 'ticketed');

      const result = await caller.emailForwarding.importTickets({
        ids: [newBandId, broken!.id, fakeUuid(PREFIX, 'nosuchimport')],
        clientToday: '2026-12-12',
      });
      const [row] = await db.select().from(emailImports).where(eq(emailImports.id, newBandId));
      assert.deepEqual(result, { imported: 1, failed: 1, missing: 1, changed: 0, showIds: { [newBandId]: row!.showId } });
      assert.equal(row!.status, 'imported');
      assert.equal(row!.ticket, null);
      assert.ok(row!.resolvedAt);
      assert.ok(row!.showId);
      const [show] = await db.select().from(shows).where(eq(shows.id, row!.showId!));
      assert.equal(show!.userId, userId);
      assert.equal(show!.date, '2022-07-04');
      assert.equal(show!.seat, 'GA');
      assert.equal(show!.ticketCount, 2);
      assert.equal((show!.sourceRefs as Record<string, unknown>).emailImportId, newBandId);

      // Importing it again from a second device is a no-op.
      assert.deepEqual(await caller.emailForwarding.importTickets({ ids: [newBandId] }), {
        imported: 0,
        failed: 0,
        missing: 1,
        changed: 0,
        showIds: {},
      });

      const dismissed = await caller.emailForwarding.dismiss({
        ids: [byName.get('already seen')!.id, broken!.id, newBandId],
      });
      assert.deepEqual(dismissed, { dismissed: 2 });
      const gone = await db
        .select()
        .from(emailImports)
        .where(and(eq(emailImports.userId, userId), eq(emailImports.status, 'dismissed')));
      assert.equal(gone.length, 2);
      assert.ok(gone.every((r) => r.ticket === null && r.resolvedAt));
      assert.deepEqual(await caller.emailForwarding.pendingCount(), { count: 2, unread: 0 });

      // Deleting the show keeps the import row, minus the link.
      await db.delete(shows).where(eq(shows.id, row!.showId!));
      const [unlinked] = await db.select().from(emailImports).where(eq(emailImports.id, newBandId));
      assert.equal(unlinked!.showId, null);
    });

    describe('a ticket for a show that is already saved', () => {
      const PLAY = `${PREFIX} Come From Away`;
      const receipt: EmailImportTicket = {
        ...TICKET,
        headliner: PLAY,
        production_name: PLAY,
        kind_hint: 'theatre',
        date: '2035-02-20',
        time: '19:00',
        seat: 'Row C 4',
        price: '$48.00',
        ticket_count: 2,
      };

      /** A watched evening show with a note, and its matinee, from a listing. */
      async function watching(name: string) {
        const userId = user(name);
        const address = await enable(userId);
        const caller = callerFor(userId);
        const show = await caller.shows.create({
          kind: 'theatre',
          headliner: { name: PLAY },
          venue: { name: VENUE_NAME, city: 'NYC', country: 'US' },
          date: '2035-02-20',
          notes: 'Bring the binoculars',
          sourceRefs: { wallet: { serialNumber: 'w-1' } },
          ticketCount: 1,
        });
        const announcementId = fakeUuid(PREFIX, `listing-${name}`);
        await db.insert(announcements).values({
          id: announcementId,
          venueId: VENUE,
          kind: 'theatre',
          headliner: PLAY,
          showDate: '2035-02-20',
          onSaleStatus: 'on_sale',
          source: 'manual',
        });
        const [evening] = await db
          .insert(performances)
          .values(
            ['19:00', '13:00'].map((localTime) => ({
              announcementId,
              venueId: VENUE,
              localDate: '2035-02-20',
              localTime,
              source: PREFIX,
              sourceId: `${name}-${localTime}`,
            })),
          )
          .returning({ id: performances.id });
        await db.update(shows).set({ performanceId: evening!.id }).where(eq(shows.id, show!.id));
        const send = async (ticket: Partial<EmailImportTicket>) =>
          (await processInboundEmail(
            { recipient: address, raw: message({ date: null }) },
            fakeDeps({ email: { ...receipt, ...ticket } }).deps,
          )).outcome;
        const mine = () => db.select().from(shows).where(eq(shows.userId, userId));
        return { userId, caller, showId: show!.id, send, mine };
      }

      it('makes the watched show ticketed, once, and keeps its id and note', async () => {
        const { caller, showId, send, mine } = await watching('promote');
        assert.equal(await send({}), 'pending');
        const [waiting] = (await caller.emailForwarding.pending()).tickets;
        assert.equal(waiting!.duplicate, false);
        assert.equal(waiting!.match?.id, showId);
        // Nothing changes before the person says so.
        assert.equal((await mine())[0]!.state, 'watching');
        await caller.emailForwarding.importTickets({ ids: [waiting!.id] });

        // The same receipt again, then one that disagrees about the price.
        for (const again of [{}, { price: '$60.00', ticket_count: 4 }]) {
          assert.equal(await send(again), 'pending');
          const [repeat] = (await caller.emailForwarding.pending()).tickets;
          assert.equal(repeat!.duplicate, true);
          await caller.emailForwarding.importTickets({ ids: [repeat!.id] });
        }

        const rows = await mine();
        assert.equal(rows.length, 1);
        const { id, state, seat, pricePaid, ticketCount, notes, sourceRefs, date } = rows[0]!;
        assert.deepEqual(
          { id, state, seat, pricePaid, ticketCount, notes, date },
          {
            id: showId,
            state: 'ticketed',
            seat: 'Row C 4',
            pricePaid: '48.00',
            ticketCount: 2,
            notes: 'Bring the binoculars',
            date: '2035-02-20',
          },
        );
        const refs = sourceRefs as { wallet: unknown; emailImportId: string };
        assert.deepEqual(refs.wallet, { serialNumber: 'w-1' });
        assert.equal(refs.emailImportId, waiting!.id);
      });

      it('keeps the matinee and next year’s show apart', async () => {
        const { caller, showId, send, mine } = await watching('apart');
        assert.equal(await send({ time: '13:00', seat: 'Row M 1' }), 'pending');
        assert.equal(await send({ date: '2036-02-20' }), 'pending');
        const { tickets } = await caller.emailForwarding.pending();
        assert.deepEqual(tickets.map((t) => [t.match, t.possible, t.duplicate]), [[null, [], false], [null, [], false]]);
        await caller.emailForwarding.importTickets({ ids: tickets.map((t) => t.id) });
        const rows = await mine();
        assert.equal(rows.length, 3);
        assert.equal(rows.find((r) => r.id === showId)!.state, 'watching');

        // Now both showings are saved, the matinee's own receipt finds it.
        await send({ time: '13:00', seat: 'Row M 1' });
        const [repeat] = (await caller.emailForwarding.pending()).tickets;
        assert.equal(repeat!.duplicate, true);
        assert.equal(rows.find((r) => r.id === repeat!.match?.id)?.seat, 'Row M 1');
      });

      it('asks when the receipt does not say which showing, and follows the answer', async () => {
        const { userId, caller, showId, send, mine } = await watching('ask');
        await send({ time: null });
        const [waiting] = (await caller.emailForwarding.pending()).tickets;
        assert.equal(waiting!.match, null);
        assert.deepEqual(waiting!.possible.map((s) => [s.id, s.time]), [[showId, '19:00']]);
        assert.equal((await mine())[0]!.state, 'watching');

        // Someone else's show is never an answer, and the ticket stays.
        const other = await watching('ask-other');
        assert.deepEqual(
          await caller.emailForwarding.importTickets({ ids: [waiting!.id], choices: { [waiting!.id]: other.showId } }),
          { imported: 0, failed: 1, missing: 0, changed: 0, showIds: {} },
        );
        assert.equal((await other.mine())[0]!.state, 'watching');

        // The complete receipt arrives before the answer: still one row.
        assert.equal(await send({}), 'merged');
        await caller.emailForwarding.importTickets({ ids: [waiting!.id], choices: { [waiting!.id]: showId } });
        const rows = await mine();
        assert.deepEqual(rows.map((r) => [r.id, r.state, r.seat]), [[showId, 'ticketed', 'Row C 4']]);
        assert.ok((await importsOf(userId)).every((r) => r.ticket === null));
      });

      it('gives a watch with no date its day only when told to', async () => {
        const { caller, showId, send, mine } = await watching('undated');
        await db.update(shows).set({ date: null, performanceId: null }).where(eq(shows.id, showId));
        await send({});
        const [waiting] = (await caller.emailForwarding.pending()).tickets;
        assert.equal(waiting!.duplicate, false);
        assert.deepEqual(waiting!.possible.map((s) => s.id), [showId]);
        await caller.emailForwarding.importTickets({ ids: [waiting!.id], choices: { [waiting!.id]: showId } });
        assert.deepEqual((await mine()).map((r) => [r.id, r.date, r.state]), [[showId, '2035-02-20', 'ticketed']]);
      });

      it('never takes a show back from past, or over a seat typed by hand', async () => {
        const { caller, showId, send, mine } = await watching('past');
        await db.update(shows).set({ state: 'past', seat: 'Row C 4', pricePaid: null }).where(eq(shows.id, showId));
        await send({});
        const [waiting] = (await caller.emailForwarding.pending()).tickets;
        await caller.emailForwarding.importTickets({ ids: [waiting!.id] });
        assert.deepEqual((await mine()).map((r) => [r.state, r.seat, r.pricePaid]), [['past', 'Row C 4', '48.00']]);
      });
    });

    it('adds a ticket once when two devices import it at the same moment', async () => {
      const userId = user('doubletap');
      const address = await enable(userId);
      const caller = callerFor(userId);
      const names = ['One', 'Two', 'Three'];
      for (const [i, name] of names.entries()) {
        const { deps } = fakeDeps({
          email: { ...TICKET, headliner: `${PREFIX} Tap ${name}`, date: `2022-08-0${i + 1}` },
        });
        const result = await processInboundEmail({ recipient: address, raw: message({}) }, deps);
        assert.equal(result.outcome, 'pending');
      }
      const ids = (await caller.emailForwarding.pending()).tickets.map((t) => t.id);
      assert.equal(ids.length, 3);

      const results = await Promise.all(
        [1, 2, 3].map(() => caller.emailForwarding.importTickets({ ids, clientToday: '2026-12-12' })),
      );
      assert.equal(results.reduce((sum, r) => sum + r.imported, 0), 3);
      assert.equal(results.reduce((sum, r) => sum + r.failed, 0), 0);
      assert.equal(results.reduce((sum, r) => sum + r.missing, 0), 6);

      const created = await db
        .select({ id: shows.id })
        .from(shows)
        .where(and(eq(shows.userId, userId), eq(shows.venueId, VENUE)));
      assert.equal(created.length, 3);
      const rows = await importsOf(userId);
      assert.ok(rows.every((r) => r.status === 'imported' && r.ticket === null && r.showId));
      assert.equal(new Set(rows.map((r) => r.showId)).size, 3);
    });

    it('takes at most one batch of ids per call', async () => {
      const userId = user('batch');
      await enable(userId);
      const caller = callerFor(userId);
      const ids = Array.from({ length: 51 }, (_, i) => fakeUuid(PREFIX, `batch${i}`));
      await assert.rejects(caller.emailForwarding.importTickets({ ids }), /BAD_REQUEST|too_big|at most/i);
      await assert.rejects(caller.emailForwarding.dismiss({ ids }), /BAD_REQUEST|too_big|at most/i);
      // The clients split a larger selection into calls of this size.
      assert.deepEqual(await caller.emailForwarding.dismiss({ ids: ids.slice(0, 50) }), { dismissed: 0 });
    });

    it('removes the address and every import when the account is deleted', async () => {
      const userId = user('deleted');
      const address = await enable(userId);
      const { deps } = fakeDeps();
      await processInboundEmail({ recipient: address, raw: message({}) }, deps);
      assert.equal((await importsOf(userId)).length, 1);

      await db.delete(users).where(eq(users.id, userId));

      const addresses = await db
        .select()
        .from(emailForwardingAddresses)
        .where(eq(emailForwardingAddresses.userId, userId));
      assert.equal(addresses.length, 0);
      assert.equal((await importsOf(userId)).length, 0);
      assert.equal(
        (await processInboundEmail({ recipient: address, raw: message({}) }, deps)).outcome,
        'unknown_recipient',
      );
    });
  });

  describe('ticketToShowInput', () => {
    it('maps a full ticket', () => {
      const input = ticketToShowInput(
        {
          ...TICKET,
          production_name: 'Tour',
          seat: 'GA',
          price: '40.00',
          ticket_count: 2,
          kind_hint: 'comedy',
        },
        'import-id',
        '2022-07-04',
      );
      assert.equal(input.kind, 'comedy');
      assert.equal(input.hasTickets, true);
      assert.deepEqual(input.headliner, { name: TICKET.headliner });
      assert.deepEqual(input.venue, { name: VENUE_NAME, city: 'NYC', stateRegion: 'NY' });
      assert.equal(input.date, '2022-07-04');
      assert.equal(input.seat, 'GA');
      assert.equal(input.pricePaid, '40.00');
      assert.equal(input.ticketCount, 2);
      assert.equal(input.productionName, 'Tour');
      assert.equal(input.sourceRefs.email, true);
      assert.equal(input.sourceRefs.emailImportId, 'import-id');
    });

    it('fills defaults and clamps what the model over-produced', () => {
      const input = ticketToShowInput(
        {
          ...TICKET,
          headliner: 'h'.repeat(5000),
          venue_name: null,
          venue_city: null,
          venue_state: null,
          date: null,
          seat: 's'.repeat(5000),
          ticket_count: 0,
          kind_hint: null,
        },
        'import-id',
        '2026-12-12',
      );
      assert.equal(input.kind, 'concert');
      assert.ok(input.headliner.name.length < 5000);
      assert.deepEqual(input.venue, { name: 'Unknown Venue', city: 'Unknown', stateRegion: undefined });
      assert.equal(input.date, '2026-12-12');
      assert.ok(input.seat!.length < 5000);
      assert.equal(input.pricePaid, undefined);
      assert.equal(input.ticketCount, 1);
      assert.equal(input.productionName, undefined);
    });

    it('keeps only values the show columns can take', () => {
      const map = (patch: Partial<EmailImportTicket>) =>
        ticketToShowInput({ ...TICKET, ...patch }, 'import-id', '2026-12-12');
      assert.equal(map({ price: '$1,095.50' }).pricePaid, '1095.50');
      assert.equal(map({ price: '95' }).pricePaid, '95');
      assert.equal(map({ price: 'about forty dollars' }).pricePaid, undefined);
      assert.equal(map({ ticket_count: 2.5 }).ticketCount, 1);
      assert.equal(map({ ticket_count: -3 }).ticketCount, 1);
    });
  });
});
