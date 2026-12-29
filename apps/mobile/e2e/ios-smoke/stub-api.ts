/**
 * A stand-in for the Showbook API, for the iOS launch check
 * (.github/workflows/mobile-ios.yml). A hosted macOS runner can't reach the
 * loopback-only e2e backend, and this check is about the native app coming
 * up, not the server. Same fixtures and response shape as the Expo web tests
 * (web-tests/helpers/session.ts).
 *
 *   npx tsx e2e/ios-smoke/stub-api.ts [port]
 */
import { createServer } from 'node:http';
import { AUDIT_STUBS } from '../../web-tests/helpers/fixtures';

const port = Number(process.argv[2] ?? 3004);

function dataFor(procedure: string): unknown {
  if (procedure in AUDIT_STUBS) return AUDIT_STUBS[procedure];
  if (procedure.startsWith('discover.')) return { items: [], hasRegions: false, nextCursor: null };
  return null;
}

createServer((req, res) => {
  req.resume();
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  const path = url.pathname.split('/api/trpc/')[1];
  res.setHeader('content-type', 'application/json');
  if (path === undefined) {
    res.statusCode = 404;
    res.end('{}');
    return;
  }
  const results = path.split(',').map((p) => ({ result: { data: { json: dataFor(p) } } }));
  res.end(JSON.stringify(url.searchParams.get('batch') === '1' ? results : results[0]));
}).listen(port, '127.0.0.1');
