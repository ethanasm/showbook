/**
 * Axiom alert Worker (Cloudflare Email Routing).
 *
 * Axiom's free plan can only email alerts. Its emails to one private address
 * land here, and each new alert starts a run of a Claude scheduled task by
 * calling the task's /fire endpoint. The run investigates and reports.
 *
 * A message starts a run only when all of these hold:
 *   - Cloudflare's own check says DMARC passed, and From is @mail.axiom.co
 *   - every Axiom link in it points at our organization (anyone can open an
 *     Axiom account and aim its alerts at this address)
 *   - it announces a triggered alert, not a resolved one
 *   - the same alert has not started a run within COOLDOWN_MINUTES, and the
 *     day's MAX_RUNS_PER_DAY is not used up
 * Anything else is accepted and dropped, so the address cannot be probed.
 *
 * If the run can't be started, the Worker throws. Cloudflare answers with a
 * temporary failure and Axiom's mail server delivers the message again. A
 * timeout counts as started, because /fire has no idempotency key and trying
 * again could start a second run. A dropped connection or a 500 is retried,
 * so in rare cases one alert starts two runs, which beats starting none.
 *
 * Setup: docs/specs/operations/axiom-alerts.md
 */

export interface Env {
  /** https://api.anthropic.com/v1/claude_code/routines/<id>/fire. Secret. */
  FIRE_URL: string;
  /** The task's API token. Secret. */
  FIRE_TOKEN: string;
  AXIOM_ORG: string;
  COOLDOWN_MINUTES?: string;
  MAX_RUNS_PER_DAY?: string;
  GATE: GateNamespace;
}

/** The parts of Cloudflare's types this Worker uses. */
export interface AlertMessage {
  readonly raw: ReadableStream<Uint8Array>;
  readonly rawSize: number;
}
interface GateNamespace {
  idFromName(name: string): unknown;
  get(id: never): { fetch(url: string, init: RequestInit): Promise<Response> };
}
export interface GateStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(entries: Record<string, unknown>): Promise<void>;
  delete(key: string): Promise<boolean>;
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
}

/** Axiom's alert emails are about 28 KB. */
const MAX_BYTES = 256 * 1024;
const MAX_TEXT = 4000;
const TIMEOUT_MS = 30_000;
const ALLOWED_FROM = /^(?:[^<>,]*<[^<>@\s,]+@mail\.axiom\.co>|[^<>@\s,]+@mail\.axiom\.co)$/i;

function log(event: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ event, ...fields }));
}

type Header = [name: string, value: string];

/** Headers in order, unfolded. Order matters: see `dmarcPassed`. */
function splitMessage(source: string): { headers: Header[]; body: string } {
  const text = source.replace(/\r\n/g, '\n');
  const end = text.indexOf('\n\n');
  const head = end < 0 ? text : text.slice(0, end);
  const headers = head
    .replace(/\n[ \t]+/g, ' ')
    .split('\n')
    .map((line): Header => {
      const colon = line.indexOf(':');
      return [line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()];
    });
  return { headers, body: end < 0 ? '' : text.slice(end + 2) };
}

function header(headers: Header[], name: string): string {
  return headers.find(([key]) => key === name)?.[1] ?? '';
}

/**
 * Cloudflare prepends its own Authentication-Results field, so only the first
 * one counts; a sender can write any others.
 */
export function dmarcPassed(headers: Header[]): boolean {
  const field = header(headers, 'authentication-results');
  // Two results in the untouched field mean one was hidden or planted.
  if (field.match(/(?<![\w.-])dmarc\s*=/gi)?.length !== 1) return false;
  let value = field;
  // Drop quoted strings and (nested) comments, which can hold sender text.
  value = value.replace(/"(?:[^"\\]|\\.)*"/g, '');
  for (let before = ''; before !== value; ) {
    before = value;
    value = value.replace(/\([^()]*\)/g, ' ');
  }
  const [server, ...results] = value.split(';').map((part) => part.trim().toLowerCase());
  const dmarc = results.filter((part) => /^dmarc\s*=/.test(part));
  return (
    server?.split(/\s/)[0] === 'mx.cloudflare.net' &&
    dmarc.length === 1 &&
    /^dmarc\s*=\s*pass(?:\s|$)/.test(dmarc[0]!)
  );
}

function decodeBody(body: string, encoding: string): string {
  let binary = body;
  if (/quoted-printable/i.test(encoding)) {
    binary = body
      .replace(/=[ \t]*\n/g, '')
      .replace(/=([0-9a-f]{2})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
  } else if (/base64/i.test(encoding)) {
    try {
      binary = atob(body.replace(/\s/g, ''));
    } catch {
      return '';
    }
  }
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

/** The first text/plain part, one level deep, which is how Axiom sends it. */
function plainText(headers: Header[], body: string): string {
  const boundary = /boundary="?([^";]+)"?/i.exec(header(headers, 'content-type'))?.[1];
  if (!boundary) return decodeBody(body, header(headers, 'content-transfer-encoding'));
  for (const chunk of `\n${body}`.split(`\n--${boundary}`).slice(1)) {
    const part = splitMessage(chunk.replace(/^[ \t]*\n/, ''));
    if (/^text\/plain/i.test(header(part.headers, 'content-type'))) {
      return decodeBody(part.body, header(part.headers, 'content-transfer-encoding'));
    }
  }
  return '';
}

export type Alert = { ok: true; key: string; text: string } | { ok: false; reason: string };

/** `raw` is the message with one character per byte. */
export function readAlert(raw: string, org: string): Alert {
  const { headers, body } = splitMessage(raw);
  if (!dmarcPassed(headers)) return { ok: false, reason: 'dmarc' };
  const from = headers.filter(([name]) => name === 'from');
  if (from.length !== 1 || !ALLOWED_FROM.test(from[0]![1])) return { ok: false, reason: 'from' };

  const text = plainText(headers, body);
  const links = [...text.matchAll(/https?:\/\/app\.axiom\.co\/([^/\s)?#]+)/gi)];
  if (links.length === 0 || links.some((link) => link[1] !== org)) {
    return { ok: false, reason: 'org' };
  }
  const monitor = /\/monitors\/view\/([\w-]+)/.exec(text)?.[1];
  if (!monitor) return { ok: false, reason: 'no_monitor' };
  // "has entered an alert state with the following message: <message>"
  const flat = text.replace(/\s+/g, ' ');
  const message = /has entered an alert state(?: with the following message:)?(.*?)View Monitor/i.exec(flat);
  if (!message) return { ok: false, reason: 'not_triggered' };

  // One monitor emails per service and event. The message names both, plus
  // the current value, which differs each time and so is left out of the key.
  const group = message[1]!.replace(/Current value of \S+/i, 'Current value of #').trim();
  const key = `${monitor}:${group.slice(0, 300)}`;
  return { ok: true, key, text: text.trim().slice(0, MAX_TEXT) };
}

const DAY_MS = 86_400_000;
/** Longer than TIMEOUT_MS, so a claim outlives the call it covers. */
const LEASE_MS = 120_000;

type GateAction = 'claim' | 'confirm' | 'release';
interface Entry {
  until: number;
  day: number;
  pending: boolean;
}

/**
 * Remembers what has started a run. One instance handles every message, one
 * at a time, so two emails arriving together can't both pass.
 *
 * A claim is a short lease until it is confirmed. If the Worker dies before
 * that, the lease runs out and a redelivery of the alert goes through.
 */
export class AlertGate {
  constructor(private readonly state: { storage: GateStorage }) {}

  async fetch(request: Request): Promise<Response> {
    const { storage } = this.state;
    const { action, key, now, cooldownMs, maxPerDay } = (await request.json()) as {
      action: GateAction;
      key: string;
      now: number;
      cooldownMs: number;
      maxPerDay: number;
    };
    const seenKey = `seen:${key}`;
    const today = Math.floor(now / DAY_MS);
    const runs = (await storage.get<{ day: number; count: number }>('runs')) ?? {
      day: today,
      count: 0,
    };

    if (action === 'confirm') {
      await storage.put({ [seenKey]: { until: now + cooldownMs, day: today, pending: false } });
      return Response.json({ result: 'confirmed' });
    }
    if (action === 'release') {
      const entry = await storage.get<Entry>(seenKey);
      await storage.delete(seenKey);
      if (entry?.day === runs.day) {
        await storage.put({ runs: { day: runs.day, count: Math.max(0, runs.count - 1) } });
      }
      return Response.json({ result: 'released' });
    }

    for (const [name, entry] of await storage.list<Entry>({ prefix: 'seen:' })) {
      if (now >= entry.until) await storage.delete(name);
    }
    const seen = await storage.get<Entry>(seenKey);
    if (seen) return Response.json({ result: seen.pending ? 'pending' : 'cooldown' });
    const count = runs.day === today ? runs.count : 0;
    if (count >= maxPerDay) return Response.json({ result: 'daily_limit' });
    await storage.put({
      [seenKey]: { until: now + LEASE_MS, day: today, pending: true },
      runs: { day: today, count: count + 1 },
    });
    return Response.json({ result: 'claimed' });
  }
}

function positive(value: string | undefined, fallback: number): number {
  return Number(value) > 0 ? Number(value) : fallback;
}

async function askGate(env: Env, action: GateAction, key: string): Promise<string> {
  const gate = env.GATE.get(env.GATE.idFromName('alerts') as never);
  const response = await gate.fetch('https://gate/', {
    method: 'POST',
    body: JSON.stringify({
      action,
      key,
      now: Date.now(),
      cooldownMs: positive(env.COOLDOWN_MINUTES, 60) * 60_000,
      maxPerDay: positive(env.MAX_RUNS_PER_DAY, 10),
    }),
  });
  return ((await response.json()) as { result: string }).result;
}

/**
 * The run has started, so a failure here must not make the sender deliver the
 * alert again. It only cuts the cooldown to what is left of the lease.
 */
async function confirm(env: Env, key: string): Promise<void> {
  try {
    await askGate(env, 'confirm', key);
  } catch {
    log('alert.confirm_failed', { key });
  }
}

export async function handleEmail(message: AlertMessage, env: Env): Promise<void> {
  if (message.rawSize > MAX_BYTES) return log('alert.ignored', { reason: 'too_large' });

  const bytes = new Uint8Array(await new Response(message.raw).arrayBuffer());
  let raw = '';
  for (const byte of bytes) raw += String.fromCharCode(byte);
  const alert = readAlert(raw, env.AXIOM_ORG);
  if (!alert.ok) return log('alert.ignored', { reason: alert.reason });

  const claim = await askGate(env, 'claim', alert.key);
  if (claim === 'pending') {
    // Another delivery of this alert is in progress. Have the sender come back.
    log('alert.pending', { key: alert.key });
    throw new Error('This alert is already being handled');
  }
  if (claim !== 'claimed') return log('alert.ignored', { reason: claim, key: alert.key });

  let response: Response;
  try {
    response = await fetch(env.FIRE_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.FIRE_TOKEN}`,
        'anthropic-version': '2026-10-21',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ text: alert.text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      log('alert.fire_timeout', { key: alert.key });
      await confirm(env, alert.key);
      return;
    }
    log('alert.fire_failed', { key: alert.key });
    await askGate(env, 'release', alert.key);
    throw error;
  }
  if (!response.ok) {
    // The statuses are explained in the runbook.
    log('alert.fire_failed', { key: alert.key, status: response.status });
    await askGate(env, 'release', alert.key);
    throw new Error(`The scheduled task answered ${response.status}`);
  }
  log('alert.fired', { key: alert.key });
  await confirm(env, alert.key);
}

export default {
  email: handleEmail,
};
