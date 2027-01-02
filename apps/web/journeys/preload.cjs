// Loaded into the journey server with `node --require`. Nothing in the app
// imports it, so none of this exists in a real build.
//
// 1. Outside services: known ones get a fixed answer, anything else is refused.
//    Every attempt is written to JOURNEY_LEDGER, one JSON line each, so a test
//    can count provider calls and prove there were none.
// 2. Clock: JOURNEY_CLOCK names a file holding a number of milliseconds to add
//    to the server's time. Changing the file moves `Date` within 100 ms.
//    Postgres keeps its own clock.
'use strict';
const fs = require('node:fs');
const net = require('node:net');

const ledgerPath = process.env.JOURNEY_LEDGER;
function record(entry) {
  if (ledgerPath) fs.appendFileSync(ledgerPath, `${JSON.stringify(entry)}\n`);
}

const modelPath = process.env.JOURNEY_MODEL ?? '';
const sellerPath = process.env.JOURNEY_SELLER ?? '';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** What each service says when it knows nothing about what was asked. */
const ANSWERS = {
  // What the test says is listed at the venue asked about (`sellerLists`).
  'app.ticketmaster.com': (url) => {
    if (url.pathname.includes('/venues/')) {
      return json({ id: 'journey', name: 'Venue', address: { line1: '2001 Gayley Rd' }, generalInfo: { generalRule: 'Clear bags only. No glass.' } });
    }
    const listed = url.pathname.endsWith('/events.json') && fs.existsSync(sellerPath) ? fs.readFileSync(sellerPath, 'utf8') : '';
    const venue = url.searchParams.get('venueId');
    const events = (listed ? JSON.parse(listed) : []).filter((e) => venue && e._embedded.venues[0].id === venue);
    return json({
      ...(events.length > 0 && { _embedded: { events } }),
      page: { size: events.length, totalElements: events.length, totalPages: events.length > 0 ? 1 : 0, number: 0 },
    });
  },
  // A day that cools down, with rain from 9 PM.
  'weatherkit.apple.com': (url) => {
    const midnight = Date.parse(url.searchParams.get('hourlyStart'));
    const hours = [16, 14.4, 13, 11, 9, 7.8, 6, 5].map((temperature, i) => ({
      forecastStart: new Date(midnight + (17 + i) * 3_600_000).toISOString(),
      temperature,
      ...(i >= 4 && { precipitationChance: 0.7, precipitationType: 'rain', precipitationIntensity: 0.8 }),
    }));
    return json({ forecastHourly: { hours } });
  },
  'places.googleapis.com': (url) => json(url.pathname.includes('autocomplete') ? { suggestions: [] } : { places: [] }),
  'nominatim.openstreetmap.org': () => json([]),
  'api.setlist.fm': () => json({ code: 404, status: 'Not Found' }, 404),
  // What the test says the model found (`modelAnswers` in stack.mjs).
  'api.groq.com': () => {
    const content = fs.existsSync(modelPath) && fs.readFileSync(modelPath, 'utf8');
    if (content === 'down') return json({ error: { message: 'Down' } }, 503);
    if (!content) return json({ error: { message: 'No model in the journey stack' } }, 400);
    return json({
      id: 'journey',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
  },
  // The venue website `venues/read-listings` reads: down, so tests store its shows themselves.
  'berkeleyplayhouse.org': () => new Response('', { status: 503 }),
  'sfplayhouse.org': () => new Response('', { status: 503 }),
  'api.resend.com': () => json({ id: 'journey-email' }),
  'itunes.apple.com': () => json({ resultCount: 0, results: [] }),
  'accounts.spotify.com': () => json({ error: 'invalid_client' }, 400),
  'api.spotify.com': () => json({ error: { status: 401, message: 'No token' } }, 401),
};

const realFetch = globalThis.fetch;
globalThis.fetch = async function journeyFetch(input, init) {
  const url = new URL(typeof input === 'string' ? input : (input.url ?? String(input)));
  if (LOOPBACK.has(url.hostname)) return realFetch(input, init);
  const answer = ANSWERS[url.hostname];
  const method = init?.method ?? input?.method ?? 'GET';
  record({ at: new Date().toISOString(), host: url.hostname, path: url.pathname, method, known: Boolean(answer) });
  if (!answer) throw new TypeError(`fetch failed: ${url.hostname} is not allowed in the journey stack`);
  return answer(url);
};

// Anything that doesn't go through fetch (an SDK on node:https, SMTP, a
// WebSocket) still has to open a socket.
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function journeyConnect(...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const options = typeof first === 'object' && first !== null ? first : { port: first, host: typeof args[1] === 'string' ? args[1] : undefined };
  const host = options.host ?? options.hostname ?? 'localhost';
  if (!options.path && !LOOPBACK.has(host)) {
    record({ at: new Date().toISOString(), host, path: `:${options.port}`, method: 'CONNECT', known: false });
    process.nextTick(() => this.destroy(Object.assign(new Error(`${host} is not allowed in the journey stack`), { code: 'ECONNREFUSED' })));
    return this;
  }
  return realConnect.apply(this, args);
};

const clockPath = process.env.JOURNEY_CLOCK;
if (clockPath) {
  let offset = 0;
  const read = () => {
    try {
      offset = Number(fs.readFileSync(clockPath, 'utf8')) || 0;
    } catch {
      offset = 0;
    }
  };
  read();
  const RealDate = Date;
  const now = () => RealDate.now() + offset;
  // Next copies Date's own properties when it wraps it, so they have to be own
  // properties here too. An inherited Date.UTC would be lost.
  const JourneyDate = function Date(...args) {
    if (!new.target) return new RealDate(now()).toString();
    return Reflect.construct(RealDate, args.length === 0 ? [now()] : args, new.target);
  };
  Object.defineProperties(JourneyDate, {
    ...Object.getOwnPropertyDescriptors(RealDate),
    now: { value: now, writable: true, configurable: true },
  });
  RealDate.prototype.constructor = JourneyDate;
  globalThis.Date = JourneyDate;

  // A job worker measures each look at its queue with Date. A clock put back in
  // the middle of one adds the whole jump to its next wait, and that queue then
  // does nothing for days.
  const realSetTimeout = globalThis.setTimeout;
  const journeySetTimeout = (fn, ms, ...args) =>
    realSetTimeout(fn, ms > 60_000 && /pg-boss[^\n]*worker\.js/.test(new Error().stack) ? 1_000 : ms, ...args);
  // With its own properties: util.promisify needs one of them.
  globalThis.setTimeout = Object.defineProperties(journeySetTimeout, Object.getOwnPropertyDescriptors(realSetTimeout));
  setInterval(read, 100).unref();
}
