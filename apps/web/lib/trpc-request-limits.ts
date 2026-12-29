import { drainCapped } from "./drain-capped";

/**
 * Bounds on one HTTP request to `/api/trpc`. tRPC and App Router route
 * handlers apply neither by default, so without these a single request could
 * carry thousands of calls, or a body as large as the client cares to send,
 * held in memory before any procedure (or its auth check) runs.
 */

/**
 * Calls in one batched request. The clients split at `TRPC_CLIENT_BATCH_SIZE`
 * (packages/shared); this is higher so app builds from before that split
 * keep working.
 */
export const TRPC_MAX_BATCH_SIZE = 50;

/**
 * Signed-in body cap. The largest real bodies are base64 photos and PDFs for
 * the playbill, ticket and festival-poster readers.
 */
export const TRPC_MAX_BODY_BYTES = 20 * 1024 * 1024;

/**
 * Body cap with no session. Only `telemetry.logEvent` is open to signed-out
 * callers and it clips its own payload at a few KB.
 */
export const TRPC_MAX_ANONYMOUS_BODY_BYTES = 64 * 1024;

export type CappedRequest =
  | { ok: true; request: Request }
  | { ok: false; reason: "too_large" | "read_failed" };

/** Read the body under the cap and hand back a request that carries it. */
export async function readCappedRequest(
  req: Request,
  opts: { signedIn: boolean },
): Promise<CappedRequest> {
  if (req.method === "GET" || req.method === "HEAD" || !req.body) {
    return { ok: true, request: req };
  }
  const max = opts.signedIn ? TRPC_MAX_BODY_BYTES : TRPC_MAX_ANONYMOUS_BODY_BYTES;
  const drained = await drainCapped(req.body, max, { stopOnOverflow: true });
  if (drained.overflowed) return { ok: false, reason: "too_large" };
  if (drained.readFailed) return { ok: false, reason: "read_failed" };
  return {
    ok: true,
    request: new Request(req.url, {
      method: req.method,
      headers: req.headers,
      body: new Uint8Array(drained.body),
      signal: req.signal,
    }),
  };
}
