import Groq from 'groq-sdk';

import { groqFetch } from './limit-usage';

/**
 * The only place a Groq client is built, so every call feeds the
 * `groq_requests` usage line.
 *
 * No SDK retries: the SDK would resend a request that timed out, and a
 * timed-out request may already have been billed. `withLlmRetry` retries the
 * failures that cannot have been (5xx, 429, connection refused) under one
 * spend reservation.
 */
export function createGroqClient(apiKey: string | undefined): Groq {
  return new Groq({ apiKey, maxRetries: 0, fetch: groqFetch });
}
