import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  flattenSearchParams,
  isSameOrigin,
  mcpBaseUrl,
  parseConsentBody,
  requestClientIp,
  safeCallbackPath,
} from '../mcp-web';

const req = (url: string, headers: Record<string, string> = {}) =>
  new Request(url, { headers });

describe('mcpBaseUrl', () => {
  it('prefers NEXTAUTH_URL and strips trailing slashes', () => {
    assert.equal(
      mcpBaseUrl(req('http://127.0.0.1:3002/api/mcp'), { NEXTAUTH_URL: 'https://show.example.com/' }),
      'https://show.example.com',
    );
  });

  it('falls back to the request origin when NEXTAUTH_URL is unset or blank', () => {
    assert.equal(mcpBaseUrl(req('https://localhost:3001/api/mcp'), {}), 'https://localhost:3001');
    assert.equal(
      mcpBaseUrl(req('https://localhost:3001/api/mcp'), { NEXTAUTH_URL: '  ' }),
      'https://localhost:3001',
    );
  });
});

describe('requestClientIp', () => {
  it('prefers cf-connecting-ip, then x-real-ip', () => {
    assert.equal(
      requestClientIp(req('https://x/', { 'cf-connecting-ip': '1.1.1.1', 'x-real-ip': '2.2.2.2' })),
      '1.1.1.1',
    );
    assert.equal(requestClientIp(req('https://x/', { 'x-real-ip': '2.2.2.2' })), '2.2.2.2');
  });

  it('takes the first x-forwarded-for hop', () => {
    assert.equal(
      requestClientIp(req('https://x/', { 'x-forwarded-for': ' 3.3.3.3 , 4.4.4.4' })),
      '3.3.3.3',
    );
  });

  it('returns null with no headers', () => {
    assert.equal(requestClientIp(req('https://x/')), null);
    assert.equal(requestClientIp(req('https://x/', { 'x-forwarded-for': ' ' })), null);
  });
});

describe('isSameOrigin', () => {
  const base = 'https://show.example.com';
  it('accepts the configured origin', () => {
    assert.equal(isSameOrigin(req('https://x/', { origin: 'https://show.example.com' }), base), true);
  });
  it('rejects other origins, a missing header and garbage', () => {
    assert.equal(isSameOrigin(req('https://x/', { origin: 'https://evil.example' }), base), false);
    assert.equal(isSameOrigin(req('https://x/'), base), false);
    assert.equal(isSameOrigin(req('https://x/', { origin: 'null' }), base), false);
  });
});

describe('safeCallbackPath', () => {
  it('keeps same-site paths', () => {
    assert.equal(
      safeCallbackPath('/oauth/authorize?client_id=a&state=b'),
      '/oauth/authorize?client_id=a&state=b',
    );
    assert.equal(safeCallbackPath(['/shows', '/x']), '/shows');
  });

  it('falls back to /home for anything that could leave the site', () => {
    for (const bad of [
      undefined,
      null,
      '',
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      'javascript:alert(1)',
      '/ok\n//evil',
    ]) {
      assert.equal(safeCallbackPath(bad), '/home', String(bad));
    }
  });
});

describe('flattenSearchParams', () => {
  it('takes the first value of repeated keys', () => {
    assert.deepEqual(flattenSearchParams({ a: '1', b: ['2', '3'], c: undefined }), {
      a: '1',
      b: '2',
      c: undefined,
    });
  });
});

describe('parseConsentBody', () => {
  it('accepts params of strings plus a boolean decision', () => {
    assert.deepEqual(parseConsentBody({ params: { client_id: 'c', state: undefined }, approve: true }), {
      params: { client_id: 'c' },
      approve: true,
    });
    assert.deepEqual(parseConsentBody({ params: { a: null }, approve: false }), {
      params: {},
      approve: false,
    });
  });

  it('rejects malformed bodies', () => {
    for (const bad of [
      null,
      'x',
      {},
      { params: {}, approve: 'yes' },
      { params: [], approve: true },
      { params: null, approve: true },
      { params: { client_id: 1 }, approve: true },
    ]) {
      assert.equal(parseConsentBody(bad), null, JSON.stringify(bad));
    }
  });
});
