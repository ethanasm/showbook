import { afterEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { BlockedUrlError } from '@showbook/api';
import { fetchHtml, fetchPage, RobotsDisallowedError, UnreadablePageError } from '../fetch-page';

// Public IP literals, so the SSRF guard needs no DNS. A new address per test
// keeps the per-host throttle from slowing the suite down.
const HTML = { 'content-type': 'text/html; charset=utf-8' };
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

function serve(routes: Record<string, () => Response>): string[] {
  const asked: string[] = [];
  mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    assert.equal(init.redirect, 'manual');
    asked.push(input);
    return routes[input]?.() ?? new Response('', { status: 404 });
  });
  return asked;
}

afterEach(() => mock.restoreAll());

describe('fetchPage', () => {
  it('returns the text of a page', async () => {
    serve({ 'http://8.8.1.1/cal': () => new Response('<title>Cal</title><p>Rent</p>', { headers: HTML }) });
    const page = await fetchPage('http://8.8.1.1/cal');
    assert.equal(page.title, 'Cal');
    assert.equal(page.text, 'Rent');
  });

  it('sends a form, and refuses to follow where it redirects', async () => {
    const sent: unknown[] = [];
    mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      if (url.endsWith('/form')) sent.push([init.method, String(init.body)]);
      return url.endsWith('/form') ? redirect('http://8.8.1.40/') : new Response('', { status: 404 });
    });
    await assert.rejects(() => fetchHtml('http://8.8.1.40/form', { a: '1 2' }), /redirects its own form/);
    assert.deepEqual(sent, [['POST', 'a=1+2']]);
  });

  it('follows a redirect and reports where it ended', async () => {
    serve({
      'http://8.8.1.2/cal': () => redirect('http://8.8.1.3/calendar/'),
      'http://8.8.1.3/calendar/': () => new Response('<a href="x">Rent</a>', { headers: HTML }),
    });
    const page = await fetchPage('http://8.8.1.2/cal');
    assert.equal(page.url, 'http://8.8.1.3/calendar/');
    assert.deepEqual([...page.links], ['http://8.8.1.3/calendar/x']);
  });

  it('never asks a private address, first or after a redirect', async () => {
    const asked = serve({
      'http://8.8.1.4/cal': () => redirect('http://169.254.169.254/latest/meta-data/'),
      'http://8.8.1.12/cal': () => redirect('http://[::ffff:127.0.0.1]:3002/'),
      'http://8.8.1.5/robots.txt': () => redirect('http://127.0.0.1:3002/'),
      'http://8.8.1.5/cal': () => new Response('ok', { headers: HTML }),
    });
    await assert.rejects(() => fetchPage('http://10.0.0.1/'), BlockedUrlError);
    await assert.rejects(() => fetchPage('http://8.8.1.4/cal'), BlockedUrlError);
    await assert.rejects(() => fetchPage('http://8.8.1.12/cal'), BlockedUrlError);
    await fetchPage('http://8.8.1.5/cal');
    assert.ok(asked.every((url) => url.startsWith('http://8.8.1.')), asked.join());
  });

  it('obeys robots.txt', async () => {
    const asked = serve({ 'http://8.8.1.6/robots.txt': () => new Response('User-agent: *\nDisallow: /cal') });
    await assert.rejects(() => fetchPage('http://8.8.1.6/cal'), RobotsDisallowedError);
    assert.deepEqual(asked, ['http://8.8.1.6/robots.txt']);
  });

  it('says why a page could not be read', async () => {
    serve({
      'http://8.8.1.7/cal': () => new Response('no', { status: 503 }),
      'http://8.8.1.8/cal': () => new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }),
    });
    await assert.rejects(() => fetchPage('http://8.8.1.7/cal'), /HTTP 503/);
    await assert.rejects(() => fetchPage('http://8.8.1.8/cal'), /application\/pdf/);
    for (const [status, message] of [[403, /blocks automated readers/], [429, /blocks automated/], [404, /no page at that address/]] as const) {
      const url = `http://8.8.3.${status - 400}/cal`;
      serve({ [url]: () => new Response('no', { status }) });
      await assert.rejects(() => fetchPage(url), message);
    }
    serve({ 'http://8.8.1.10/cal': () => redirect('/cal') });
    mock.timers.enable({ apis: ['setTimeout'] });
    const looped = assert.rejects(() => fetchPage('http://8.8.1.10/cal'), /keeps redirecting/);
    const ticker = setInterval(() => mock.timers.tick(2_000), 5);
    await looped;
    clearInterval(ticker);
    mock.timers.reset();
    mock.method(globalThis, 'fetch', async () => {
      throw new TypeError('fetch failed');
    });
    await assert.rejects(
      () => fetchPage('http://8.8.1.11/cal'),
      (err: Error) => err instanceof UnreadablePageError && /didn't answer/.test(err.message),
    );
  });

  it('stops reading an endless page', async () => {
    let pulled = 0;
    const chunk = new TextEncoder().encode('x'.repeat(500_000));
    serve({
      'http://8.8.1.9/cal': () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              pulled++;
              controller.enqueue(chunk);
            },
          }),
          { headers: HTML },
        ),
    });
    await fetchPage('http://8.8.1.9/cal');
    assert.ok(pulled < 10, `${pulled} chunks`);
  });
});
