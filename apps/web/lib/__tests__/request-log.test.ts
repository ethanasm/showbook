import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

type Payload = Record<string, unknown>;
const LOGS: Payload[] = [];

mock.module('@showbook/observability', {
  namedExports: { child: () => ({ info: (payload: Payload) => LOGS.push(payload) }) },
});

let withRequestLog: typeof import('../request-log').withRequestLog;
before(async () => {
  ({ withRequestLog } = await import('../request-log'));
});
beforeEach(() => {
  LOGS.length = 0;
});

describe('withRequestLog', () => {
  it('logs the template, not the requested path, and passes arguments through', async () => {
    const GET = withRequestLog(
      'GET',
      '/api/shows/[id]/ical',
      async (_req: Request, ctx: { id: string }) => new Response(ctx.id, { status: 404 }),
    );
    const res = await GET(new Request('https://x.test/api/shows/abc/ical?token=secret'), { id: 'abc' });
    assert.equal(await res.text(), 'abc');
    assert.equal(LOGS.length, 1);
    assert.deepEqual(
      { ...LOGS[0], durationMs: 0 },
      { event: 'http.request', method: 'GET', route: '/api/shows/[id]/ical', status: 404, durationMs: 0 },
    );
  });

  it('logs a 500 and rethrows when the handler throws', async () => {
    const POST = withRequestLog('POST', '/api/x', () => {
      throw new Error('boom');
    });
    await assert.rejects(POST(), /boom/);
    assert.equal(LOGS[0]!.status, 500);
  });

  it('wraps every API route, under its own path', () => {
    const app = join(__dirname, '../../app');
    const skipped = /^\/api\/(test|health|trpc)\//;
    const routes = readdirSync(join(app, 'api'), { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('route.ts'))
      .map((f) => `/api/${f.replace(/\/route\.ts$/, '')}`)
      .filter((r) => !skipped.test(`${r}/`));
    assert.ok(routes.length > 20);
    for (const route of routes) {
      const source = readFileSync(join(app, route, 'route.ts'), 'utf8');
      assert.doesNotMatch(
        source,
        /^export\s*(const\s*)?\{[^}]*\b(GET|POST|PUT|PATCH|DELETE)\b/m,
        `${route} exports a handler without withRequestLog`,
      );
      const exported = [
        ...source.matchAll(/^export (?:const|(?:async )?function) (GET|POST|PUT|PATCH|DELETE)\b(.*)$/gm),
      ];
      assert.ok(exported.length > 0, `${route} exports no handler`);
      for (const [, method, rest] of exported) {
        const wrapped = rest!.replaceAll('"', "'");
        assert.ok(
          wrapped.startsWith(` = withRequestLog('${method}', '${route}',`),
          `${route} ${method} is not wrapped in withRequestLog with its own path`,
        );
      }
    }
  });
});
