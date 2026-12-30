/**
 * The time limit on AI request records. Langfuse keeps everything unless you
 * pay for its retention setting: the free plan only hides records after 30
 * days, and what it hides can no longer be listed to delete it. So this runs
 * nightly and deletes them before that. `/privacy` and `/account-deletion`
 * promise 30 days. It covers deleted accounts too, which is why account
 * deletion doesn't call Langfuse.
 */

/** Under 30 with room to spare, so a failing job can be noticed and fixed. */
export const LANGFUSE_RETENTION_DAYS = 21;
/** Older records stay, by the operator's choice, even if a bigger plan shows them again. */
const KEEP_BEFORE = new Date('2026-12-30T08:00:00Z');

const DAY_MS = 86_400_000;
const TIMEOUT_MS = 30_000;
/** Langfuse's limits: 1,000 rows a page, 1,000 traces a delete, 30 reads a minute on the free plan. */
const PAGE_SIZE = 1000;
const MAX_PAGES = 25;

interface ObservationsPage {
  data: { traceId?: string | null }[];
  meta: { cursor?: string | null };
}

/**
 * Asks Langfuse to delete every trace older than `LANGFUSE_RETENTION_DAYS` and
 * returns how many, or null when Langfuse isn't configured. It deletes in the
 * background, so a trace can be counted again the next night. Throws when
 * Langfuse refuses.
 */
export async function deleteOldTraces(now: Date = new Date()): Promise<number | null> {
  const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
  const secretKey = process.env.LANGFUSE_SECRET_KEY;
  if (!publicKey || !secretKey) return null;

  const cutoff = new Date(now.getTime() - LANGFUSE_RETENTION_DAYS * DAY_MS);
  if (cutoff <= KEEP_BEFORE) return 0;

  const base = process.env.LANGFUSE_BASEURL?.replace(/\/+$/, '') || 'https://cloud.langfuse.com';
  const authorization = `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString('base64')}`;
  const call = async (method: 'GET' | 'DELETE', path: string, body?: unknown): Promise<Response> => {
    const res = await fetch(`${base}/api/public/${path}`, {
      method,
      headers: { authorization, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // The path without its query, and never the response, which can quote records.
    if (!res.ok) throw new Error(`Langfuse answered ${res.status} to ${method} ${path.split('?')[0]}`);
    return res;
  };

  const query = new URLSearchParams({
    fields: 'core',
    limit: String(PAGE_SIZE),
    fromStartTime: KEEP_BEFORE.toISOString(),
    toStartTime: cutoff.toISOString(),
  });
  // Every page is read before anything is deleted, so deleting can't shift them.
  const traceIds = new Set<string>();
  let more = true;
  for (let page = 0; more && page < MAX_PAGES; page++) {
    const { data, meta } = (await (await call('GET', `v2/observations?${query}`)).json()) as ObservationsPage;
    for (const { traceId } of data) if (traceId) traceIds.add(traceId);
    // A page can be empty and still have a next one.
    more = Boolean(meta.cursor);
    if (meta.cursor) query.set('cursor', meta.cursor);
  }

  const ids = [...traceIds];
  for (let i = 0; i < ids.length; i += PAGE_SIZE) {
    await call('DELETE', 'traces', { traceIds: ids.slice(i, i + PAGE_SIZE) });
  }
  // What was found is deleted first, so the next run gets further.
  if (more) throw new Error(`Langfuse has more than ${MAX_PAGES} pages of old records`);
  return ids.length;
}
