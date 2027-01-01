/**
 * Alert Worker (Cloudflare Email Routing).
 *
 * The free plans behind our alerts can all send email. Alert emails sent or
 * forwarded to one private address land here, and each new alert starts a run
 * of a Claude scheduled task by calling the task's /fire endpoint. The run
 * investigates and reports.
 *
 * A message starts a run only when all of these hold:
 *   - Cloudflare's own check says DMARC passed, and From is a sender below
 *   - it is about something of ours, since anyone can open an account with
 *     these services and aim its alerts at this address:
 *       Axiom         the Axiom links are to our organization
 *       UptimeRobot   the checked URL is on one of our sites
 *       Cloudflare    the account named in dashboard links is ours
 *       Google Cloud  the project named in console links is ours
 *       health email  From is HEALTH_FROM, which only our apps can send as
 *     UptimeRobot's proof is the weakest: anyone can check our public sites
 *     from their own account. So its alerts have a smaller daily limit, which
 *     leaves runs for the others. Health emails have a limit of their own.
 *   - it announces a triggered alert, not a resolved one, or it is a health
 *     email that found something
 *   - the same alert has not started a run within COOLDOWN_MINUTES, and the
 *     day's MAX_RUNS_PER_DAY is not used up
 * Anything else is accepted and dropped, so the address cannot be probed. A
 * source whose variable is not set is refused.
 *
 * If the run can't be started, the Worker throws. Cloudflare answers with a
 * temporary failure and the sending mail server delivers the message again. A
 * timeout counts as started, because /fire has no idempotency key and trying
 * again could start a second run. A dropped connection or a 500 is retried,
 * so in rare cases one alert starts two runs, which beats starting none.
 *
 * Once a day the Worker also checks Tiny Transit and Pinpoints itself, emails
 * the result to HEALTH_TO, logs it to Axiom and starts a run if something is
 * wrong (health.ts).
 *
 * Setup: docs/specs/operations/axiom-alerts.md
 */

import { checkPinpoints, checkTinyTransit, logSummary, render, rollup, type HealthEnv, type Report } from './health';

/** What makes an alert ours, per source. */
export interface Ours {
  AXIOM_ORG: string;
  /** Host names of the sites UptimeRobot checks, separated by spaces. */
  SITE_HOSTS?: string;
  CLOUDFLARE_ACCOUNT?: string;
  GOOGLE_PROJECT?: string;
  /** The address Showbook and VPT send their health emails from. */
  HEALTH_FROM?: string;
}

export interface Env extends Ours, HealthEnv {
  /** https://api.anthropic.com/v1/claude_code/routines/<id>/fire. Secret. */
  FIRE_URL: string;
  /** The task's API token. Secret. */
  FIRE_TOKEN: string;
  COOLDOWN_MINUTES?: string;
  MAX_RUNS_PER_DAY?: string;
  GATE: GateNamespace;
  /** Who gets the daily health emails, and the address they come from. */
  HEALTH_TO?: string;
  HEALTH_SENDER?: string;
  EMAIL?: { send(message: { from: { name: string; email: string }; to: string; subject: string; text: string }): Promise<unknown> };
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

/** The largest alert emails seen are Cloudflare's, about 73 KB. */
const MAX_BYTES = 256 * 1024;
const MAX_TEXT = 4000;
const TIMEOUT_MS = 30_000;
/** Of MAX_RUNS_PER_DAY, how many UptimeRobot mail may use. */
const MAX_UPTIME_RUNS = 4;
/** On top of MAX_RUNS_PER_DAY: one for each app's daily health email. */
const MAX_HEALTH_RUNS = 4;
const MAX_NESTING = 4;
/** One plain address, bare or after a display name. */
const FROM = /^(?:[^<>,]*<([^<>@\s,]+@[^<>@\s,]+)>|([^<>@\s,]+@[^<>@\s,]+))$/;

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

/** An encoded header (RFC 2047), which any non-ASCII subject arrives as. */
function decodeWords(value: string): string {
  return value
    .replace(/(\?=) +(?==\?)/g, '$1')
    .replace(/=\?[\w-]+\?([bq])\?([^?\s]*)\?=/gi, (_, encoding: string, word: string) =>
      /b/i.test(encoding)
        ? decodeBody(word, 'base64')
        : decodeBody(word.replace(/_/g, ' '), 'quoted-printable'),
    );
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' };

function decodeEntities(value: string): string {
  return value.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|nbsp));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[(name as string).toLowerCase()]!;
    const code = dec ? Number(dec) : parseInt(hex as string, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

/** Cuts out elements whose content is not text. Linear, whatever the input. */
function dropHidden(html: string): string {
  const open = /<(style|script|head)[\s>]/gi;
  const closes = { style: /<\/style/gi, script: /<\/script/gi, head: /<\/head/gi };
  let kept = '';
  let at = 0;
  for (let match; (match = open.exec(html)); ) {
    kept += `${html.slice(at, match.index)} `;
    const close = closes[match[1]!.toLowerCase() as keyof typeof closes];
    close.lastIndex = match.index;
    const end = close.exec(html);
    if (!end) {
      // A head may go unclosed in valid HTML. Its tag alone is dropped later.
      if (/head/i.test(match[1]!)) return kept + html.slice(match.index);
      return kept;
    }
    at = open.lastIndex = end.index;
  }
  return kept + html.slice(at);
}

/** Visible text of an HTML body, for senders that leave out text/plain. */
function htmlText(html: string): string {
  return decodeEntities(dropHidden(html).replace(/<[^<>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

interface Content {
  text: string;
  /** Every URL in the text and in the HTML's links. */
  links: string[];
}

/** The first text/plain part, or else the first HTML part as text. */
function readContent(headers: Header[], body: string): Content {
  let plain = '';
  let html = '';
  const read = (partHeaders: Header[], partBody: string, depth: number) => {
    const type = header(partHeaders, 'content-type') || (depth === 0 ? 'text/plain' : '');
    const boundary = /boundary="?([^";]+)"?/i.exec(type)?.[1];
    if (boundary) {
      if (depth === MAX_NESTING) return;
      for (const chunk of `\n${partBody}`.split(`\n--${boundary}`).slice(1)) {
        const part = splitMessage(chunk.replace(/^[ \t]*\n/, ''));
        read(part.headers, part.body, depth + 1);
      }
    } else if (/^text\/plain/i.test(type)) {
      plain ||= decodeBody(partBody, header(partHeaders, 'content-transfer-encoding'));
    } else if (/^text\/html/i.test(type)) {
      html ||= decodeBody(partBody, header(partHeaders, 'content-transfer-encoding'));
    }
  };
  read(headers, body, 0);
  const hrefs = [...html.matchAll(/\bhref=["']([^"']+)["']/gi)].map((match) => decodeEntities(match[1]!));
  return {
    text: plain || htmlText(html),
    links: [...(plain.match(/https?:\/\/[^\s)<>"]+/gi) ?? []), ...hrefs],
  };
}

export type Alert =
  | { ok: true; key: string; text: string }
  | { ok: false; reason: string; code?: string; link?: string };

const refuse = (reason: string): Alert => ({ ok: false, reason });

/** True when `find` matches something in the links, and only ever `ours`. */
function allOurs(links: string[], find: RegExp, ours: string | undefined): boolean {
  const found = links.flatMap((link) => [...link.matchAll(find)].map((match) => match[1]!));
  return Boolean(ours) && found.length > 0 && found.every((value) => value === ours);
}

function readAxiom({ text }: Content, ours: Ours): Alert {
  const links = [...text.matchAll(/https?:\/\/app\.axiom\.co\/([^/\s)?#]+)/gi)];
  if (links.length === 0 || links.some((link) => link[1] !== ours.AXIOM_ORG)) return refuse('org');
  const monitor = /\/monitors\/view\/([\w-]+)/.exec(text)?.[1];
  if (!monitor) return refuse('no_monitor');
  // "has entered an alert state with the following message: <message>"
  const flat = text.replace(/\s+/g, ' ');
  const message = /has entered an alert state(?: with the following message:)?(.*?)View Monitor/i.exec(flat);
  if (!message) return refuse('not_triggered');

  // One monitor emails per service and event. The message names both, plus
  // the current value, which differs each time and so is left out of the key.
  const group = message[1]!.replace(/Current value of \S+/i, 'Current value of #').trim();
  return { ok: true, key: `${monitor}:${group.slice(0, 300)}`, text: text.trim().slice(0, MAX_TEXT) };
}

function readUptimeRobot({ text }: Content, ours: Ours, subject: string): Alert {
  if (!/^(?:test:\s*)?monitor is down\b/i.test(subject)) return refuse('not_triggered');
  // The last one, because the monitor's name comes first and can say anything.
  const checked = [...text.matchAll(/Checked URL[\s#*-]*(https?:\/\/[^\s<>)"]+)/gi)].at(-1)?.[1];
  if (!checked || !URL.canParse(checked)) return refuse('org');
  const { host } = new URL(checked);
  if (!(ours.SITE_HOSTS ?? '').split(/\s+/).includes(host)) return refuse('org');
  // The test button's mail has "TEST:" in front. All tests share one key, so
  // they neither use up a real alert's cooldown nor many of the day's runs.
  // The path is left out of the key, because whoever sets up a monitor picks it.
  const site = /^test:/i.test(subject) ? 'test' : host;
  return { ok: true, key: `${UPTIME_KEY}${site}`, text: withSubject(subject, text) };
}

// Cloudflare and Google put the state in the subject around the alert's own
// name, so only its place in the subject tells "resolved" from a name with
// that word in it.

function readCloudflare({ text, links }: Content, ours: Ours, subject: string): Alert {
  const account = /^https:\/\/dash\.cloudflare\.com\/([0-9a-f]{32})\b/gi;
  if (!allOurs(links, account, ours.CLOUDFLARE_ACCOUNT)) return refuse('org');
  if (!/^\[alert\]/i.test(subject) || /\b(?:resolved|recovered|ended)[.!]?$/i.test(subject)) {
    return refuse('not_triggered');
  }
  const policy = firstMatch(links, /\/notifications\/edit\/([0-9a-f]+)/i);
  // The rest of the mail is about the notification, not the alert.
  const body = text.split(/Why\s+am\s+I\s+receiving\s+this\s+email/i)[0]!;
  return { ok: true, key: keyOf('cloudflare', policy, subject), text: withSubject(subject, body) };
}

function readGoogle({ text, links }: Content, ours: Ours, subject: string): Alert {
  const consoleLinks = links.filter((link) => /^https:\/\/console\.cloud\.google\.com\//i.test(link));
  if (!allOurs(consoleLinks, /[?&]project=([\w-]+)/gi, ours.GOOGLE_PROJECT)) return refuse('org');
  if (!/^\[alert\b(?! resolved)/i.test(subject)) return refuse('not_triggered');
  const policy = firstMatch(consoleLinks, /\/policies\/(\d+)/i);
  return { ok: true, key: keyOf('google', policy, subject), text: withSubject(subject, text) };
}

/**
 * Gmail won't forward here until someone opens the link in this mail, or types
 * its code back. Google has sent either one. The mail also has a link that
 * cancels the request (/mail/uf-), which must never be the one logged.
 */
function readForwardingRequest({ text, links }: Content): Alert {
  return {
    ok: false,
    reason: 'forwarding_confirmation',
    code: /confirmation code[\s:]*(\d{6,12})\b/i.exec(text)?.[1],
    // The lookbehind keeps a long run of dots from being tried at every dot.
    link: links.map((link) => link.replace(/(?<![.,;])[.,;]+$/, '')).find(confirmsForwarding),
  };
}

/** Same rule as the app's own gmail-confirmation.ts. */
function confirmsForwarding(link: string): boolean {
  if (!URL.canParse(link)) return false;
  const { protocol, hostname, pathname } = new URL(link);
  return (
    protocol === 'https:' &&
    /^mail(?:-settings)?\.google\.com$/.test(hostname) &&
    /^\/mail\/(?:u\/\d+\/)?vf-/.test(pathname)
  );
}

const UPTIME_KEY = 'uptimerobot:';
const HEALTH_KEY = 'health:';

/** The nightly health emails of Showbook and VPT, when they found something. */
function readHealth({ text }: Content, subject: string): Alert {
  const match = /^\[(Showbook|VPT) health\] (OK|WARN|FAIL|UNKNOWN)\b/.exec(subject);
  if (!match) return refuse('not_health');
  if (match[2] === 'OK') return refuse('healthy');
  // They name the day's top spenders by address, which a run has no use for.
  const anonymous = text.replace(/[^\s<>()@,;:]+@[^\s<>()@,;:]+/g, '[address]');
  return { ok: true, key: `${HEALTH_KEY}${match[1]!.toLowerCase()}`, text: withSubject(subject, anonymous) };
}

function firstMatch(links: string[], find: RegExp): string {
  for (const link of links) {
    const found = find.exec(link)?.[1];
    if (found) return found;
  }
  return '';
}

function keyOf(source: string, policy: string, subject: string): string {
  return `${source}:${policy}:${subject.slice(0, 300)}`;
}

/** Links that act without a sign-in stay out of what the task reads. */
function withSubject(subject: string, text: string): string {
  const safe = text.replace(/https?:\/\/[^\s<>)"]+/gi, (link) =>
    /token|unsubscribe/i.test(link) ? '[link removed]' : link,
  );
  return `${subject}\n\n${safe.trim()}`.slice(0, MAX_TEXT);
}

/** `raw` is the message with one character per byte. */
export function readAlert(raw: string, ours: Ours): Alert {
  const { headers, body } = splitMessage(raw);
  if (!dmarcPassed(headers)) return refuse('dmarc');
  const from = headers.filter(([name]) => name === 'from');
  const parsed = from.length === 1 ? FROM.exec(from[0]![1]) : null;
  const sender = (parsed?.[1] ?? parsed?.[2] ?? '').toLowerCase();
  const subject = decodeWords(header(headers, 'subject')).trim();

  if (sender.endsWith('@mail.axiom.co')) return readAxiom(readContent(headers, body), ours);
  if (ours.HEALTH_FROM && sender === ours.HEALTH_FROM) return readHealth(readContent(headers, body), subject);
  switch (sender) {
    case 'alert@uptimerobot.com':
      return readUptimeRobot(readContent(headers, body), ours, subject);
    case 'noreply@notify.cloudflare.com':
      return readCloudflare(readContent(headers, body), ours, subject);
    case 'alerting-noreply@google.com':
      return readGoogle(readContent(headers, body), ours, subject);
    case 'forwarding-noreply@google.com':
      return readForwardingRequest(readContent(headers, body));
    default:
      return refuse('from');
  }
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
    const health = key.startsWith(HEALTH_KEY) ? 1 : 0;
    const uptime = key.startsWith(UPTIME_KEY) ? 1 : 0;
    const stored = await storage.get<{ day: number; count: number; uptime?: number; health?: number }>('runs');
    const runs = { day: today, count: 0, uptime: 0, health: 0, ...stored };

    if (action === 'confirm') {
      await storage.put({ [seenKey]: { until: now + cooldownMs, day: today, pending: false } });
      return Response.json({ result: 'confirmed' });
    }
    if (action === 'release') {
      const entry = await storage.get<Entry>(seenKey);
      await storage.delete(seenKey);
      if (entry?.day === runs.day) {
        await storage.put({
          runs: {
            day: runs.day,
            count: Math.max(0, runs.count - (1 - health)),
            uptime: Math.max(0, runs.uptime - uptime),
            health: Math.max(0, runs.health - health),
          },
        });
      }
      return Response.json({ result: 'released' });
    }

    for (const [name, entry] of await storage.list<Entry>({ prefix: 'seen:' })) {
      if (now >= entry.until) await storage.delete(name);
    }
    const seen = await storage.get<Entry>(seenKey);
    if (seen) return Response.json({ result: seen.pending ? 'pending' : 'cooldown' });
    const count = runs.day === today ? runs.count : 0;
    const uptimeCount = runs.day === today ? runs.uptime : 0;
    const healthCount = runs.day === today ? runs.health : 0;
    // Health emails have their own limit, so they never use up an alert's run.
    const full = health
      ? healthCount >= MAX_HEALTH_RUNS
      : count >= maxPerDay || (uptime && uptimeCount >= MAX_UPTIME_RUNS);
    if (full) return Response.json({ result: 'daily_limit' });
    await storage.put({
      [seenKey]: { until: now + LEASE_MS, day: today, pending: true },
      runs: { day: today, count: count + 1 - health, uptime: uptimeCount + uptime, health: healthCount + health },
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
  const alert = readAlert(raw, env);
  if (!alert.ok) return log('alert.ignored', { reason: alert.reason, code: alert.code, link: alert.link });
  await startRun(alert, env);
}

/** Throws when the run couldn't be started and trying again makes sense. */
async function startRun(alert: { key: string; text: string }, env: Env): Promise<void> {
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

async function reportHealth(report: Report, env: Env, waitMs?: number): Promise<void> {
  const status = rollup(report.checks);
  const { subject, text } = render(report);
  log('health.checked', { app: report.id, status, checks: report.checks });
  if (!(await logSummary(report, env, waitMs))) log('health.log_failed', { app: report.id });
  try {
    if (!env.EMAIL || !env.HEALTH_TO || !env.HEALTH_SENDER) throw { code: 'not_set_up' };
    await env.EMAIL.send({ from: { name: report.app, email: env.HEALTH_SENDER }, to: env.HEALTH_TO, subject, text });
  } catch (error) {
    // Cloudflare's code only (E_RECIPIENT_NOT_ALLOWED): the message can hold the address.
    log('health.email_failed', { app: report.id, code: (error as { code?: unknown }).code ?? 'unknown' });
  }
  if (status === 'ok') return;
  try {
    await startRun({ key: `${HEALTH_KEY}${report.id}`, text: withSubject(subject, text) }, env);
  } catch {
    // Already logged. Nothing retries a timer, and the email went out anyway.
    log('health.run_failed', { app: report.id });
  }
}

export async function handleSchedule(env: Env, waitMs?: number): Promise<void> {
  const now = Date.now();
  await Promise.all([
    checkTinyTransit(env, now, waitMs).then((report) => reportHealth(report, env, waitMs)),
    checkPinpoints(now, waitMs).then((report) => reportHealth(report, env, waitMs)),
  ]);
}

export default {
  email: handleEmail,
  scheduled: (_event: unknown, env: Env) => handleSchedule(env),
};
