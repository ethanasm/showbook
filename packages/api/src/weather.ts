/**
 * The forecast for the hours of an outdoor show, from Apple's WeatherKit REST
 * API. Off unless `WEATHERKIT_SERVICE_ID`, `WEATHERKIT_KEY_ID`,
 * `WEATHERKIT_PRIVATE_KEY` and `APPLE_TEAM_ID` are set.
 *
 * Apple is told where the venue is, and nothing about who asks. One answer
 * serves everyone at the same place and day for an hour. Anything missing,
 * stale or out of range is null, and the page shows nothing.
 */

import { z } from 'zod';
import { Limit, Scope, Window } from 'mcp-budget-governor';
import type { Database } from '@showbook/db';
import { child } from '@showbook/observability';
import type { ShowClock } from '@showbook/shared';
import { planCovers } from './access-policy';
import { parsePrivateKey, signAppleJwt } from './apple-auth';
import { admitCount, COUNT_FAIL_MODE } from './budget';
import { currentCostActor } from './cost-actor';

const log = child({ component: 'api.weather' });

const HOUR = 3_600_000;
const TIMEOUT_MS = 6_000;
const MAX_KEPT = 200;
/** How long a refusal or an outage is remembered. */
const RETRY_MS = 5 * 60_000;
/** Apple forecasts ten days of hours; the page asks on the day. */
const AHEAD_MS = 36 * HOUR;
/** Until when a show without a known end is taken to last. */
const USUAL_HOURS = 4;
/** Well inside the 500,000 a month that come with the developer account. */
const DAILY_CALLS = 2_000;

const answer = z.object({
  forecastHourly: z.object({
    metadata: z.object({ expireTime: z.string().optional() }).optional(),
    hours: z.array(
      z.object({
        forecastStart: z.string(),
        temperature: z.number(),
        precipitationChance: z.number().default(0),
        precipitationType: z.string().default('clear'),
        precipitationIntensity: z.number().default(0),
      }),
    ),
  }),
});
export type WeatherHour = z.infer<typeof answer>['forecastHourly']['hours'][number];

export interface ShowForecast {
  /** "58° → 46°F · Light rain after 9 PM" */
  line: string;
  /** After this the page stops showing it. */
  validUntil: string;
  legalUrl: string;
}

export const WEATHER_LEGAL_URL = 'https://weatherkit.apple.com/legal-attribution.html';

interface Kept {
  hours: WeatherHour[] | null;
  until: number;
}
const kept = new Map<string, { until: number; answer: Promise<Kept> }>();

export const forgetForecasts = () => kept.clear();

let reportedBadKey = false;

function weatherToken(now: number, env: NodeJS.ProcessEnv = process.env): string | null {
  const { APPLE_TEAM_ID: team, WEATHERKIT_SERVICE_ID: service, WEATHERKIT_KEY_ID: kid, WEATHERKIT_PRIVATE_KEY: key } = env;
  if (!team || !service || !kid || !key) return null;
  try {
    const iat = Math.floor(now / 1000);
    return signAppleJwt(parsePrivateKey(key), { kid, id: `${team}.${service}` }, { iss: team, iat, exp: iat + 600, sub: service });
  } catch {
    // The error text can quote the key, so it is not logged.
    if (!reportedBadKey) log.error({ event: 'weather.config_error' }, 'WEATHERKIT_PRIVATE_KEY is unreadable');
    reportedBadKey = true;
    return null;
  }
}

async function fetchHours(place: string, from: number, now: number): Promise<Kept> {
  const failed = { hours: null, until: now + RETRY_MS };
  const token = weatherToken(now);
  if (!token) return failed;
  const daily = new Limit({ name: 'weatherkit_daily', cap: DAILY_CALLS, window: Window.DAY, scope: Scope.GLOBAL, failMode: COUNT_FAIL_MODE });
  if (!(await admitCount(daily, {}))) {
    log.warn({ event: 'weather.daily_limit' }, 'Weather paused until tomorrow');
    return failed;
  }
  const query = new URLSearchParams({
    dataSets: 'forecastHourly',
    hourlyStart: new Date(from).toISOString(),
    hourlyEnd: new Date(from + 30 * HOUR).toISOString(),
  });
  try {
    const res = await fetch(`https://weatherkit.apple.com/api/v1/weather/en/${place}?${query}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      log.warn({ event: 'weather.request_failed', status: res.status }, 'Apple refused the forecast');
      return failed;
    }
    const { forecastHourly } = answer.parse(await res.json());
    const expires = Date.parse(forecastHourly.metadata?.expireTime ?? '');
    return { hours: forecastHourly.hours, until: Math.min(Number.isFinite(expires) ? Math.max(expires, now + RETRY_MS) : Infinity, now + HOUR) };
  } catch (err) {
    log.warn({ event: 'weather.request_failed', err }, 'No forecast from Apple');
    return failed;
  }
}

/** One request for everyone at that place, that day and that hour. */
async function hoursAt(latitude: number, longitude: number, dayStart: number, now: number): Promise<Kept> {
  const place = `${latitude.toFixed(2)}/${longitude.toFixed(2)}`;
  const key = `${place}@${dayStart}`;
  const had = kept.get(key);
  if (had && had.until > now) return had.answer;
  if (kept.size >= MAX_KEPT) forgetForecasts();
  // Until it answers, others wait for the same request.
  const entry = { until: now + TIMEOUT_MS * 2, answer: fetchHours(place, dayStart, now) };
  kept.set(key, entry);
  const fresh = await entry.answer;
  entry.until = fresh.until;
  return fresh;
}

const WET = 0.4;
const isWet = (hour: WeatherHour) => hour.precipitationType !== 'clear' && hour.precipitationChance >= WET;

/** "58° → 46°F · Light rain after 9 PM", or null without an hour to go by. */
export function forecastLine(hours: readonly WeatherHour[], timeZone: string, fahrenheit: boolean): string | null {
  const [first, last] = [hours[0], hours.at(-1)];
  if (!first || !last) return null;
  const degrees = (c: number) => Math.round(fahrenheit ? c * 1.8 + 32 : c);
  const [from, to] = [degrees(first.temperature), degrees(last.temperature)];
  const unit = fahrenheit ? '°F' : '°C';
  const wet = hours.find(isWet);
  let note = from - to >= (fahrenheit ? 15 : 8) ? 'Much colder by the end' : hours.some((h) => h.precipitationType !== 'clear' && h.precipitationChance >= 0.15) ? 'Rain unlikely' : 'No rain expected';
  if (wet) {
    const heaviest = Math.max(...hours.filter(isWet).map((h) => h.precipitationIntensity));
    const type = wet.precipitationType === 'rain' ? (heaviest < 2.5 ? 'Light rain' : heaviest < 7.6 ? 'Rain' : 'Heavy rain') : { snow: 'Snow', sleet: 'Sleet', hail: 'Hail' }[wet.precipitationType] ?? 'Rain or snow';
    const hour = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric' }).format(new Date(wet.forecastStart));
    note = wet === first ? `${type} likely` : `${type} after ${hour}`;
  }
  return `${from === to ? `${from}${unit}` : `${from}° → ${to}${unit}`} · ${note}`;
}

export async function showForecast(
  db: Database,
  venue: { latitude: number | null; longitude: number | null; outdoorSource: string | null; country: string },
  clock: ShowClock | null,
  now: number = Date.now(),
): Promise<ShowForecast | null> {
  if (!venue.outdoorSource || venue.latitude === null || venue.longitude === null) return null;
  if (!clock?.startsAt || !clock.dayStartsAt || !clock.timeZone) return null;
  const starts = Date.parse(clock.startsAt);
  const from = clock.doorsAt ? Date.parse(clock.doorsAt) : starts;
  const to = clock.endsAt ? Date.parse(clock.endsAt) : starts + USUAL_HOURS * HOUR;
  if (now >= to || from - now > AHEAD_MS) return null;
  if (!(await planCovers(db, currentCostActor(), { api: 'weatherkit' }, new Date(now)))) return null;
  const { hours, until } = await hoursAt(venue.latitude, venue.longitude, Date.parse(clock.dayStartsAt), now);
  // Hours that are over say nothing any more.
  const ahead = (hours ?? []).filter(({ forecastStart }) => {
    const at = Date.parse(forecastStart);
    return at + HOUR > Math.max(from, now) && at < to;
  });
  const line = forecastLine(ahead, clock.timeZone, /^(US|USA|United States.*)$/i.test(venue.country));
  return line ? { line, validUntil: new Date(until).toISOString(), legalUrl: WEATHER_LEGAL_URL } : null;
}
