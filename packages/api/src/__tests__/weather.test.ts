import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { after, beforeEach, describe, it, mock } from 'node:test';
import { db } from '@showbook/db';
import type { ShowClock } from '@showbook/shared';
import { forecastLine, forgetForecasts, showForecast, type WeatherHour } from '../weather';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const KEYS = {
  APPLE_TEAM_ID: 'TEAM',
  WEATHERKIT_SERVICE_ID: 'me.example.weather',
  WEATHERKIT_KEY_ID: 'KEY',
  WEATHERKIT_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
};
const had = Object.fromEntries(Object.keys(KEYS).map((key) => [key, process.env[key]]));

// 7 PM in Berkeley, doors at 6:30.
const START = Date.parse('2027-02-21T03:00:00Z');
const HOUR = 3_600_000;
const clock = {
  zone: 'PT',
  timeZone: 'America/Los_Angeles',
  start: '19:00',
  doors: '18:30',
  ends: null,
  dayStartsAt: '2027-02-20T08:00:00.000Z',
  doorsAt: new Date(START - HOUR / 2).toISOString(),
  startsAt: new Date(START).toISOString(),
  endsAt: null,
  overAt: null,
} satisfies ShowClock;
const greek = { latitude: 37.8739, longitude: -122.2546, outdoorSource: 'https://greek.test/about', country: 'US' };
const hour = (offset: number, celsius: number, rain = 0): WeatherHour => ({
  forecastStart: new Date(START + offset * HOUR).toISOString(),
  temperature: celsius,
  precipitationChance: rain,
  precipitationType: rain ? 'rain' : 'clear',
  precipitationIntensity: rain,
});
const evening = [hour(-2, 16), hour(-1, 14.4), hour(0, 13), hour(1, 11), hour(2, 9, 0.6), hour(3, 7.8, 0.7), hour(4, 2)];

describe('weather for an outdoor show', () => {
  let asked: { url: string; token: string }[] = [];
  let reply: () => Response = () => Response.json({ forecastHourly: { hours: evening } });
  mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    asked.push({ url, token: (init.headers as Record<string, string>).authorization!.slice(7) });
    return reply();
  });
  beforeEach(() => {
    forgetForecasts();
    asked = [];
    reply = () => Response.json({ forecastHourly: { hours: evening } });
    Object.assign(process.env, KEYS);
  });
  after(() => {
    mock.restoreAll();
    for (const [key, value] of Object.entries(had)) value === undefined ? delete process.env[key] : (process.env[key] = value);
  });
  const now = START - 2 * HOUR;

  it('covers the hours of the show and says when it rains', async () => {
    const forecast = await showForecast(db, greek, clock, now);
    assert.equal(forecast?.line, '58° → 46°F · Light rain after 9 PM');
    assert.equal(forecast.validUntil, new Date(now + HOUR).toISOString());
    const { url, token } = asked[0]!;
    assert.match(url, /^https:\/\/weatherkit\.apple\.com\/api\/v1\/weather\/en\/37\.87\/-122\.25\?dataSets=forecastHourly/);
    const [header, claims, signature] = token.split('.');
    assert.deepEqual(JSON.parse(Buffer.from(header!, 'base64url').toString()), { alg: 'ES256', kid: 'KEY', id: 'TEAM.me.example.weather' });
    assert.equal(JSON.parse(Buffer.from(claims!, 'base64url').toString()).sub, 'me.example.weather');
    assert.ok(verify('sha256', Buffer.from(`${header}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature!, 'base64url')));
  });

  it('asks once for everyone at the same place, and again after an hour', async () => {
    await Promise.all([showForecast(db, greek, clock, now), showForecast(db, { ...greek, latitude: 37.8712 }, clock, now)]);
    await showForecast(db, greek, clock, now + HOUR - 1);
    assert.equal(asked.length, 1);
    await showForecast(db, greek, clock, now + HOUR);
    assert.equal(asked.length, 2);
  });

  it('asks nothing for an indoor show, one without a start, one far away or one that is over', async () => {
    assert.equal(await showForecast(db, { ...greek, outdoorSource: null }, clock, now), null);
    assert.equal(await showForecast(db, { ...greek, latitude: null }, clock, now), null);
    assert.equal(await showForecast(db, greek, { ...clock, startsAt: null }, now), null);
    assert.equal(await showForecast(db, greek, null, now), null);
    assert.equal(await showForecast(db, greek, clock, START - 72 * HOUR), null);
    assert.equal(await showForecast(db, greek, clock, START + 4 * HOUR), null);
    delete process.env.WEATHERKIT_KEY_ID;
    assert.equal(await showForecast(db, greek, clock, now), null);
    process.env.WEATHERKIT_KEY_ID = 'KEY';
    process.env.WEATHERKIT_PRIVATE_KEY = 'nonsense';
    forgetForecasts();
    assert.equal(await showForecast(db, greek, clock, now), null);
    assert.equal(asked.length, 0);
  });

  it('shows nothing during an outage, waits five minutes, then recovers', async () => {
    for (const bad of [() => new Response(null, { status: 503 }), () => Response.json({ other: 1 })]) {
      forgetForecasts();
      asked = [];
      reply = bad;
      assert.equal(await showForecast(db, greek, clock, now), null);
      assert.equal(await showForecast(db, greek, clock, now + 60_000), null);
      assert.equal(asked.length, 1);
      reply = () => Response.json({ forecastHourly: { hours: evening } });
      assert.ok(await showForecast(db, greek, clock, now + 5 * 60_000));
    }
  });

  // Counted in memory: unit tests run without a database.
  it('asks no more once the day’s requests are used up', async () => {
    for (let n = 0; n < 2_010; n += 100) {
      await Promise.all(Array.from({ length: 100 }, (_, i) => showForecast(db, { ...greek, longitude: -100 + (n + i) / 100 }, clock, now)));
    }
    const before = asked.length;
    assert.ok(before <= 2_000 && before > 1_900, `${before} went out`);
    assert.equal(await showForecast(db, { ...greek, longitude: 1 }, clock, now), null);
    assert.equal(asked.length, before);
  });

  it('says less when there is less to say', () => {
    const say = (hours: WeatherHour[], fahrenheit = true) => forecastLine(hours, 'America/Los_Angeles', fahrenheit);
    assert.equal(say([]), null);
    assert.equal(say([hour(0, 15), hour(1, 15)]), '59°F · No rain expected');
    assert.equal(say([hour(0, 15, 0.35), hour(1, 15)]), '59°F · Rain unlikely');
    assert.equal(say([hour(0, 25), hour(1, 15)]), '77° → 59°F · Much colder by the end');
    assert.equal(say([hour(0, 12, 0.5), hour(1, 11)], false), '12° → 11°C · Light rain likely');
    assert.equal(say([hour(0, 1), { ...hour(1, 0, 0.9), precipitationType: 'snow' }], false), '1° → 0°C · Snow after 8 PM');
  });
});
