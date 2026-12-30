import { completeCheckout, isSignedBy, syncAccount, webBilling } from '@showbook/api';
import { db } from '@showbook/db';
import { child } from '@showbook/observability';
import { timingSafeEqual, createHash } from 'node:crypto';
import { z } from 'zod';
import { drainCapped } from './drain-capped';

const log = child({ component: 'web.billing_webhook' });

const MAX_BYTES = 512 * 1024;

function answer(status: number): Response {
  return Response.json({ ok: status === 200 }, { status, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * The body as JSON once its signature checks out, else the answer to give.
 * Anything but a 200 makes the sender deliver it again.
 */
async function readSigned(
  request: Request,
  provider: 'stripe' | 'revenuecat',
  secret: string,
  signature: string | null,
): Promise<{ event: unknown } | Response> {
  const { body, overflowed, readFailed } = signature
    ? await drainCapped(request.body, MAX_BYTES, { stopOnOverflow: true })
    : { body: Buffer.alloc(0), overflowed: false, readFailed: null };
  if (overflowed) return answer(413);
  if (readFailed) return answer(400);
  if (!isSignedBy(secret, signature, body)) {
    log.warn({ event: 'billing.webhook.unauthorized', provider }, 'Webhook signature rejected');
    return answer(401);
  }
  try {
    return { event: JSON.parse(body.toString('utf8')) };
  } catch {
    return answer(400);
  }
}

/** `work` gives false when it should be tried again later. */
async function handle(
  provider: 'stripe' | 'revenuecat',
  work: () => Promise<boolean>,
): Promise<Response> {
  try {
    return answer((await work()) ? 200 : 503);
  } catch (err) {
    log.error({ event: 'billing.webhook.failed', provider, err }, 'Webhook failed; it will be sent again');
    return answer(500);
  }
}

const stripeEvent = z.object({
  type: z.string(),
  data: z.object({
    object: z.object({ id: z.string(), metadata: z.record(z.string(), z.string()).nullish() }),
  }),
});

/** A finished checkout. Other apps and servers on the Stripe account land here too, and are ignored. */
export async function handleStripeWebhook(request: Request): Promise<Response> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webBilling() || !secret) return answer(404);
  const read = await readSigned(request, 'stripe', secret, request.headers.get('stripe-signature'));
  if (read instanceof Response) return read;
  const event = stripeEvent.safeParse(read.event).data;
  if (event?.type !== 'checkout.session.completed') return answer(200);
  const { id, metadata } = event.data.object;
  if (metadata?.app !== 'showbook') return answer(200);
  return handle('stripe', async () => (await completeCheckout(db, id)) !== 'pending');
}

const ids = z.array(z.string()).nullish();
const revenueCatEvent = z.object({
  event: z.object({
    type: z.string(),
    event_timestamp_ms: z.number().optional(),
    app_user_id: z.string().nullish(),
    original_app_user_id: z.string().nullish(),
    aliases: ids,
    transferred_from: ids,
    transferred_to: ids,
  }),
});

function sameText(a: string, b: string): boolean {
  const hash = (text: string) => createHash('sha256').update(text).digest();
  return timingSafeEqual(hash(a), hash(b));
}

/** Something changed for these accounts. What changed is read from RevenueCat, never from here. */
export async function handleRevenueCatWebhook(request: Request): Promise<Response> {
  const auth = process.env.REVENUECAT_WEBHOOK_AUTH;
  const secret = process.env.REVENUECAT_WEBHOOK_SIGNING_SECRET;
  if (!webBilling() || !auth || !secret) return answer(404);
  if (!sameText(request.headers.get('authorization') ?? '', auth)) {
    log.warn({ event: 'billing.webhook.unauthorized', provider: 'revenuecat' }, 'Webhook password rejected');
    return answer(401);
  }
  const read = await readSigned(
    request,
    'revenuecat',
    secret,
    request.headers.get('x-revenuecat-webhook-signature'),
  );
  if (read instanceof Response) return read;
  const event = revenueCatEvent.safeParse(read.event).data?.event;
  if (!event) return answer(200);
  const from = new Set(event.transferred_from ?? []);
  const accounts = new Set(
    [
      event.app_user_id,
      event.original_app_user_id,
      ...(event.aliases ?? []),
      ...from,
      ...(event.transferred_to ?? []),
    ].filter((id): id is string => Boolean(id)),
  );
  const eventAt = event.event_timestamp_ms ? new Date(event.event_timestamp_ms) : undefined;
  return handle('revenuecat', async () => {
    for (const id of accounts) await syncAccount(db, id, { eventAt, movedAway: from.has(id) });
    return true;
  });
}
