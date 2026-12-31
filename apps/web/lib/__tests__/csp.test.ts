/** Content-Security-Policy header builder: uploaded video playback & Apple connect. */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildAppleConnectCsp, buildCspDirectives } from '../csp';

function directiveValue(csp: string, name: string): string {
  const entry = csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name} `));
  assert.ok(entry, `Expected CSP directive "${name}" in: ${csp}`);
  return entry.slice(name.length + 1);
}

describe('buildCspDirectives', () => {
  it('allows blob: and R2 storage origins in media-src for uploaded video playback', () => {
    const csp = buildCspDirectives({ isDev: false });
    const mediaSrc = directiveValue(csp, 'media-src').split(/\s+/);

    assert.ok(mediaSrc.includes("'self'"));
    assert.ok(mediaSrc.includes('data:'));
    assert.ok(mediaSrc.includes('blob:'));
    assert.ok(mediaSrc.includes('https://*.r2.cloudflarestorage.com'));
    assert.ok(mediaSrc.includes('https://*.scdn.co'));
    assert.ok(mediaSrc.includes('https://*.mzstatic.com'));
    assert.ok(mediaSrc.includes('https://*.itunes.apple.com'));

    const connectSrc = directiveValue(csp, 'connect-src');
    assert.doesNotMatch(connectSrc, /\bws:/);
  });

  it('adds ws/wss to connect-src in dev mode', () => {
    const csp = buildCspDirectives({ isDev: true });
    const connectSrc = directiveValue(csp, 'connect-src');
    assert.match(connectSrc, /\bws:\s+wss:/);
  });

  it('appends a valid https R2_PUBLIC_URL origin to media-src and ignores invalid or http values', () => {
    const withCustom = buildCspDirectives({
      isDev: false,
      r2PublicUrl: 'https://media.showbook.example/uploads/',
    });
    assert.ok(
      directiveValue(withCustom, 'media-src')
        .split(/\s+/)
        .includes('https://media.showbook.example'),
    );

    const withHttp = buildCspDirectives({
      isDev: false,
      r2PublicUrl: 'http://media.showbook.example',
    });
    assert.equal(
      directiveValue(withHttp, 'media-src').includes('media.showbook.example'),
      false,
    );

    const withGarbage = buildCspDirectives({
      isDev: false,
      r2PublicUrl: 'not a url',
    });
    assert.equal(directiveValue(withGarbage, 'media-src').includes('not'), false);
  });
});

describe('buildAppleConnectCsp', () => {
  it('preserves media-src while widening connect-src and frame-src for Apple MusicKit', () => {
    const base = buildCspDirectives({ isDev: false });
    const apple = buildAppleConnectCsp(base);

    assert.equal(directiveValue(apple, 'media-src'), directiveValue(base, 'media-src'));
    assert.match(directiveValue(apple, 'connect-src'), /https:\/\/\*\.apple\.com/);
    assert.match(directiveValue(apple, 'frame-src'), /https:\/\/\*\.apple\.com/);
  });
});
