import { TRPC_ERROR_CODES_BY_KEY } from "@trpc/server/rpc";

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

/**
 * The answer to a refused body, in the shape tRPC clients parse. Signed out,
 * a body over the small cap is normally a signed-in client whose session has
 * expired, so it is told that: the clients sign out on UNAUTHORIZED, and a
 * bare 413 would leave them retrying.
 */
export function bodyRejectedResponse(
  url: string,
  opts: { reason: "too_large" | "read_failed"; signedIn: boolean },
): Response {
  const { pathname, searchParams } = new URL(url);
  const paths = decodeURIComponent(pathname.replace(/^.*\/api\/trpc\//, ""))
    .split(",")
    .slice(0, TRPC_MAX_BATCH_SIZE);
  const [code, status, message] =
    opts.reason === "read_failed"
      ? (["BAD_REQUEST", 400, "The request was cut off."] as const)
      : opts.signedIn
        ? (["PAYLOAD_TOO_LARGE", 413, "That file is too large."] as const)
        : (["UNAUTHORIZED", 401, "Please sign in again."] as const);
  const errors = paths.map((path) => ({
    error: {
      json: {
        message,
        code: TRPC_ERROR_CODES_BY_KEY[code],
        data: { code, httpStatus: status, path, dailyLimit: null },
      },
    },
  }));
  return Response.json(searchParams.get("batch") === "1" ? errors : errors[0], { status });
}
