/** What the Stripe and RevenueCat clients share. */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { child } from '@showbook/observability';
import { isTransientFetchError, transientErrorCode } from '../transient-fetch';

const log = child({ component: 'api.billing' });

export type Provider = 'stripe' | 'revenuecat';

export class BillingProviderError extends Error {
  constructor(
    readonly provider: Provider,
    readonly status: number,
    /** The provider's own code, such as `resource_missing`. */
    readonly code: string | null,
    /** Which setting it refused, when it says. */
    readonly param: string | null = null,
    /** How long it asks us to wait. */
    readonly retryAfterMs = 0,
  ) {
    super(`${provider} answered ${status}${code ? ` (${code})` : ''}${param ? ` for ${param}` : ''}`);
    this.name = 'BillingProviderError';
  }
}

/**
 * One request, tried again once if the connection dropped. A repeated write has
 * to be safe: Stripe's carry an idempotency key, and RevenueCat's are.
 */
export async function requestJson(
  provider: Provider,
  url: string,
  init: RequestInit,
  /** When to give up, in milliseconds. */
  until = Infinity,
): Promise<unknown> {
  const send = () =>
    fetch(url, {
      ...init,
      signal: AbortSignal.timeout(Math.max(1, Math.min(15_000, until - Date.now()))),
    });
  const res = await send().catch((err: unknown) => {
    if (!isTransientFetchError(err)) throw err;
    log.warn(
      { event: 'billing.request.retry', provider, code: transientErrorCode(err) },
      'Payment provider request dropped; trying again',
    );
    return send();
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    // Stripe nests its error; RevenueCat doesn't. The message can quote a key.
    const error = (body as { error?: unknown } | null)?.error ?? body;
    const { code, param } = (error ?? {}) as { code?: unknown; param?: unknown };
    throw new BillingProviderError(
      provider,
      res.status,
      code == null ? null : String(code),
      typeof param === 'string' ? param : null,
      (Number(res.headers.get('retry-after')) || 0) * 1000,
    );
  }
  return body;
}

const TOLERANCE_S = 5 * 60;

/**
 * Check a webhook's `t=<seconds>,v1=<hex>` header. Stripe and RevenueCat sign
 * the same way: HMAC-SHA256 over `<t>.<raw body>`.
 */
export function isSignedBy(
  secret: string,
  header: string | null,
  body: Buffer,
  now: Date = new Date(),
): boolean {
  const parts = (header ?? '').split(',').map((part) => part.trim().split('='));
  const t = parts.find(([name]) => name === 't')?.[1] ?? '';
  if (!/^\d+$/.test(t) || Math.abs(now.getTime() / 1000 - Number(t)) > TOLERANCE_S) return false;
  const expected = createHmac('sha256', secret).update(`${t}.`).update(body).digest();
  return parts.some(([name, value]) => {
    const given = name === 'v1' ? Buffer.from(value ?? '', 'hex') : null;
    return given?.length === expected.length && timingSafeEqual(given, expected);
  });
}
