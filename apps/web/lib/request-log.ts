import { child } from '@showbook/observability';

const log = child({ component: 'web.http' });

type RouteHandler<Args extends unknown[], Res extends Response> = (...args: Args) => Res | Promise<Res>;

/**
 * Wrap a route handler so each request logs one `http.request` line. tRPC
 * procedures log the same event from their own middleware, and health probes
 * are left out: they would bury the real traffic.
 *
 * `route` is the template, never the requested path, which can carry ids and
 * tokens. `durationMs` runs until the handler returns its Response, so for a
 * streamed body it is the time to the first byte.
 */
export function withRequestLog<Args extends unknown[], Res extends Response>(
  method: string,
  route: string,
  handler: RouteHandler<Args, Res>,
): (...args: Args) => Promise<Res> {
  return async (...args) => {
    const startedAt = Date.now();
    let status = 500; // what Next answers when the handler throws
    try {
      const response = await handler(...args);
      status = response.status;
      return response;
    } finally {
      log.info(
        { event: 'http.request', method, route, status, durationMs: Date.now() - startedAt },
        'API request',
      );
    }
  };
}
