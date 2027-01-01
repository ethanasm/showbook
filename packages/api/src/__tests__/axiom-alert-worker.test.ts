/**
 * The Axiom alert Worker (`infra/alert-worker`): which emails may start a
 * Claude run, how often, and what happens when the run can't be started.
 */

import { describe, it, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  AlertGate,
  dmarcPassed,
  handleEmail,
  handleSchedule,
  readAlert,
  type Env,
  type GateStorage,
} from '../../../../infra/alert-worker/src/index';

const ORG = 'example-org';
const OURS = {
  AXIOM_ORG: ORG,
  SITE_HOSTS: 'www.example.test app.example.test',
  CLOUDFLARE_ACCOUNT: 'a'.repeat(32),
  GOOGLE_PROJECT: 'our-project-1',
};
const PASS = 'mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass';

interface Options {
  auth?: string[];
  from?: string[];
  org?: string;
  value?: string;
  state?: string;
  extra?: string;
}

/** Shaped like a real Axiom alert: multipart, quoted-printable, soft breaks. */
function email(options: Options = {}): string {
  const org = options.org ?? ORG;
  return [
    ...(options.auth ?? [PASS]).map((value) => `Authentication-Results: ${value}`),
    'Content-Type: multipart/alternative;',
    ' boundary="b0unda4y"',
    'Subject: Axiom monitor Error burst triggered',
    ...(options.from ?? ['Axiom <no-reply@mail.axiom.co>']).map((value) => `From: ${value}`),
    'Message-Id: <1@mail.axiom.co>',
    '',
    '--b0unda4y',
    'Content-Transfer-Encoding: quoted-printable',
    'Content-Type: text/plain; charset="utf-8"',
    '',
    `Description: More than 25 error logs.=C2=A0${options.extra ?? ''}`,
    '',
    'This message is to notify you that the monitor Error burst =',
    'has',
    options.state ?? 'entered an alert state with the following message:=C2=A0',
    '',
    `Current value of ${options.value ?? '128'} is above the threshold value of 25 for service: showb=`,
    'ook',
    '',
    'View Monitor',
    `( https://app.axiom.co/${org}/monitors/view/mon1TOR )`,
    '',
    `View Query ( https://app.axiom.co/${org}/query?qid=3Dabc )`,
    '--b0unda4y',
    'Content-Type: text/html; charset="utf-8"',
    '',
    '<p>html copy</p>',
    '--b0unda4y--',
    '',
  ].join('\r\n');
}

function fakeStorage(): GateStorage {
  const data = new Map<string, unknown>();
  return {
    get: async <T>(key: string) => data.get(key) as T | undefined,
    put: async (entries) => {
      for (const [key, value] of Object.entries(entries)) data.set(key, value);
    },
    delete: async (key) => data.delete(key),
    list: async <T>({ prefix }: { prefix: string }) =>
      new Map([...data].filter(([key]) => key.startsWith(prefix))) as Map<string, T>,
  };
}

function fakeEnv(overrides: Partial<Env> & { gate?: { fetch: AlertGate['fetch'] } } = {}): Env {
  const gate = overrides.gate ?? new AlertGate({ storage: fakeStorage() });
  return {
    FIRE_URL: 'https://api.example.test/fire',
    FIRE_TOKEN: 'token',
    ...OURS,
    GATE: {
      idFromName: (name) => name,
      get: () => ({ fetch: (url, init) => gate.fetch(new Request(url, init)) }),
    },
    ...overrides,
  };
}

function send(raw: string, env: Env, rawSize?: number) {
  const bytes = new TextEncoder().encode(raw);
  return handleEmail({ raw: new Response(bytes).body!, rawSize: rawSize ?? bytes.byteLength }, env);
}

let logs: string[] = [];
function stub(respond: () => Response | Promise<Response>) {
  logs = [];
  mock.method(console, 'log', (line: string) => logs.push(line));
  const calls: Array<{ url: string; init: RequestInit }> = [];
  mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return respond();
  });
  return calls;
}
const ok = () => Response.json({ type: 'routine_fire' });

afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});

describe('readAlert', () => {
  it('reads a triggered alert and leaves the changing value out of its key', () => {
    const first = readAlert(email(), OURS);
    const second = readAlert(email({ value: '4096' }), OURS);
    assert.ok(first.ok && second.ok);
    assert.match(first.text, /Current value of 128 is above .* for service: showbook/);
    assert.match(first.text, /Error burst has/);
    assert.doesNotMatch(first.text, /html copy/);
    assert.equal(first.key, second.key);
    assert.match(first.key, /^mon1TOR:.*service: showbook$/);
  });

  it('keeps apart alerts that differ only in a digit', () => {
    const state = (model: string) =>
      `entered an alert state with the following message: Current value of 1 is above 0 for event: limit.warning ${model}`;
    const small = readAlert(email({ state: state('gpt-20b') }), OURS);
    const large = readAlert(email({ state: state('gpt-120b') }), OURS);
    assert.ok(small.ok && large.ok);
    assert.notEqual(small.key, large.key);
  });

  it('reads the mail behind the Test button on an Axiom notifier', () => {
    // Text of a real one, 2026-12-29.
    const text = [
      'This message is to notify you that the monitor System Check: All Systems Go!',
      'has entered an alert state with the following message: ',
      '',
      'Surprise! This is just a test notification.',
      '',
      `View Monitor ( https://app.axiom.co/${ORG}/monitors/view/test-check )`,
    ].join('\n');
    const alert = readAlert(
      `Authentication-Results: ${PASS}\nFrom: no-reply@mail.axiom.co\n\n${text}`,
      OURS,
    );
    assert.ok(alert.ok);
    assert.match(alert.key, /^test-check:/);
  });

  it('decodes base64 and single-part bodies', () => {
    const text = `has entered an alert state with the following message: é View Monitor https://app.axiom.co/${ORG}/monitors/view/m1`;
    const raw = (encoding: string, body: string) =>
      `Authentication-Results: ${PASS}\nFrom: <a@mail.axiom.co>\nContent-Transfer-Encoding: ${encoding}\n\n${body}`;
    const alert = readAlert(raw('base64', Buffer.from(text).toString('base64')), OURS);
    assert.ok(alert.ok);
    assert.equal(alert.text, text);
    assert.deepEqual(readAlert(raw('base64', '!'), OURS), { ok: false, reason: 'org' });
  });

  it('refuses mail that is not a triggered alert from our Axiom organization', () => {
    const cases: Array<[Options, string]> = [
      [{ auth: [] }, 'dmarc'],
      [{ from: ['Axiom <no-reply@mail.axiom.co.evil.test>'] }, 'from'],
      [{ from: ['"<no-reply@mail.axiom.co>" <a@evil.test>'] }, 'from'],
      [{ from: ['a@evil.test, Axiom <no-reply@mail.axiom.co>'] }, 'from'],
      [{ from: ['Axiom <a@mail.axiom.co>', 'Axiom <b@mail.axiom.co>'] }, 'from'],
      [{ org: 'someone-else' }, 'org'],
      [{ org: 'someone-else', extra: ` https://app.axiom.co/${ORG}/monitors/view/x` }, 'org'],
      [{ state: 'resolved with the following message:' }, 'not_triggered'],
    ];
    for (const [options, reason] of cases) {
      assert.deepEqual(readAlert(email(options), OURS), { ok: false, reason });
    }
  });
});

describe('readAlert, other sources', () => {
  const account = OURS.CLOUDFLARE_ACCOUNT;
  const mail = (from: string, subject: string, body: string, type = 'text/plain') =>
    [
      `Authentication-Results: ${PASS}`,
      `From: ${from}`,
      `Subject: ${subject}`,
      `Content-Type: ${type}; charset=utf-8`,
      '',
      body,
    ].join('\r\n');

  const robot = (subject: string, url: string) =>
    mail(
      'UptimeRobot <alert@uptimerobot.com>',
      subject,
      `<HEAD><Style>p{}</STYLE></head><SCRIPT>hidden()</Script><h1>App Health is down.</h1><p>Checked URL</p><h2><a href="${url}">${url}</a></h2><p>Root cause</p><h2>HTTP 502 - Bad Gateway</h2>`,
      'text/html',
    );

  it('reads an UptimeRobot outage, which comes as HTML only', () => {
    const url = 'https://app.example.test/ready';
    const down = readAlert(robot('Monitor is DOWN: App Health', url), OURS);
    assert.ok(down.ok);
    assert.equal(down.key, 'uptimerobot:app.example.test');
    assert.match(down.text, /^Monitor is DOWN: App Health\n\n.*HTTP 502 - Bad Gateway/);
    assert.doesNotMatch(down.text, /<|p\{\}|hidden/);

    const test = readAlert(robot('TEST: Monitor is DOWN: App Health', url), OURS);
    assert.ok(test.ok);
    assert.equal(test.key, 'uptimerobot:test');
  });

  it('keeps the body of HTML whose head is never closed', () => {
    const url = 'https://app.example.test/ready';
    const raw = robot('Monitor is DOWN: App Health', url).replace(/<HEAD>.*<\/Script>/, '<head><title>x</title>');
    const down = readAlert(raw, OURS);
    assert.ok(down.ok);
    assert.match(down.text, /HTTP 502/);
  });

  it('refuses UptimeRobot mail that is a recovery or about another site', () => {
    const refused = (raw: string, reason: string, ours: typeof OURS | { AXIOM_ORG: string } = OURS) =>
      assert.deepEqual(readAlert(raw, ours), { ok: false, reason });
    refused(robot('Monitor is UP: App Health', 'https://app.example.test/'), 'not_triggered');
    refused(robot('Monitor is DOWN: x', 'https://made-up.example.test/'), 'org');
    refused(robot('Monitor is DOWN: x', 'https://app.example.test.evil.test/'), 'org');
    refused(robot('Monitor is DOWN: x', 'https://app.example.test@evil.test/'), 'org');
    refused(robot('Monitor is DOWN: x', 'https://app.example.test/'), 'org', { AXIOM_ORG: ORG });
  });

  const cloudflare = (subject: string, id: string, extra = '') =>
    mail(
      'Cloudflare <noreply@notify.cloudflare.com>',
      subject,
      `Review: https://dash.cloudflare.com/${id}/notifications/edit/1 ${extra}\nTrigger: 7 > 5\n\nWhy am I receiving this email?\nUnsubscribe: https://notifications.cloudflare.com/x?token=SECRET`,
    );

  it('reads a Cloudflare alert from our account, without its unsubscribe link', () => {
    const subject = "[Alert] Custom Alert 'Feed failing' triggered";
    const alert = readAlert(cloudflare(subject, account), OURS);
    assert.ok(alert.ok);
    assert.equal(alert.key, `cloudflare:1:${subject}`);
    assert.match(alert.text, /Trigger: 7 > 5/);
    assert.doesNotMatch(alert.text, /SECRET/);

    const other = 'b'.repeat(32);
    for (const [raw, reason] of [
      [cloudflare(subject, other), 'org'],
      [cloudflare(subject, account, `https://dash.cloudflare.com/${other}/x`), 'org'],
      [cloudflare("[Alert] 'Feed failing' resolved", account), 'not_triggered'],
    ] as const) {
      assert.deepEqual(readAlert(raw, OURS), { ok: false, reason });
    }
  });

  it('reads a Google Cloud alert from our project', () => {
    const google = (subject: string, project: string) =>
      mail(
        'Google Cloud Alerting <alerting-noreply@google.com>',
        subject,
        `<p>Memory above 85%</p><a href="https://console.cloud.google.com/monitoring/alerting?x=1&amp;project=${project}">View</a>`,
        'text/html',
      );
    const alert = readAlert(google('[ALERT] Memory', 'our-project-1'), OURS);
    assert.ok(alert.ok);
    assert.equal(alert.key, 'google::[ALERT] Memory');
    assert.match(alert.text, /Memory above 85%/);
    assert.deepEqual(readAlert(google('[ALERT] Memory', 'our-project-12'), OURS), {
      ok: false,
      reason: 'org',
    });
    for (const subject of ['[RESOLVED] Memory', '[ALERT RESOLVED] Memory', 'Alert resolved: Memory']) {
      assert.deepEqual(readAlert(google(subject, 'our-project-1'), OURS), {
        ok: false,
        reason: 'not_triggered',
      });
    }
  });

  it('is not fooled by a monitor name that quotes one of our URLs', () => {
    const raw = robot('Monitor is DOWN: x', 'https://evil.test/').replace(
      'App Health is down.',
      'Checked URL https://app.example.test/ is down.',
    );
    assert.deepEqual(readAlert(raw, OURS), { ok: false, reason: 'org' });
  });

  it('decodes encoded subjects before judging them', () => {
    const word = (text: string) => `=?UTF-8?B?${Buffer.from(text).toString('base64')}?=`;
    const url = 'https://app.example.test/';
    const down = readAlert(robot(word('Monitor is DOWN: App — web'), url), OURS);
    assert.ok(down.ok);
    assert.match(down.text, /^Monitor is DOWN: App — web\n/);
    const quoted = readAlert(robot('=?utf-8?Q?Monitor_is_DOWN:?= =?utf-8?Q?_caf=C3=A9?=', url), OURS);
    assert.ok(quoted.ok);
    assert.match(quoted.text, /^Monitor is DOWN: café\n/);
    assert.deepEqual(readAlert(cloudflare(word('[Alert] ‘x’ resolved'), account), OURS), {
      ok: false,
      reason: 'not_triggered',
    });
  });

  it('tells the state from an alert name that contains a state word', () => {
    assert.ok(readAlert(cloudflare("[Alert] 'Host not resolved' triggered", account), OURS).ok);
    assert.deepEqual(readAlert(cloudflare('Your weekly summary', account), OURS), {
      ok: false,
      reason: 'not_triggered',
    });
  });

  it('drops links with a token even when the footer is worded differently', () => {
    const raw = cloudflare("[Alert] 'x' triggered", account).replace('Why am I', 'Why did I');
    const alert = readAlert(raw, OURS);
    assert.ok(alert.ok);
    assert.doesNotMatch(alert.text, /SECRET/);
  });

  it('reads nested parts and numeric entities', () => {
    const link = `https:&#x2F;&#47;console.cloud.google.com/monitoring/alerting/policies/42?project&#61;our-project-1`;
    const raw = [
      `Authentication-Results: ${PASS}`,
      'From: alerting-noreply@google.com',
      'Subject: [ALERT] Disk',
      'Content-Type: multipart/mixed; boundary=outer',
      '',
      '--outer',
      'Content-Type: multipart/alternative; boundary=inner',
      '',
      '--inner',
      'Content-Type: text/html',
      '',
      `<p>Disk above 80&#37;</p><a href="${link}">View</a>`,
      '--inner--',
      '--outer--',
    ].join('\n');
    const alert = readAlert(raw, OURS);
    assert.ok(alert.ok);
    assert.equal(alert.key, 'google:42:[ALERT] Disk');
    assert.match(alert.text, /Disk above 80%/);
  });

  it('stays fast on a large hostile body', () => {
    // CPU time, because a busy CI machine stretches the clock. Reading these
    // takes about half a second; one slow pattern takes far more than ten.
    const started = process.cpuUsage();
    const pieces = ['<', '<style ', '</style ', '<style>', '&#', 'href="', 'Checked URL ', ' ', '.'];
    for (const piece of pieces) {
      const start = piece === '.' ? 'https://mail.google.com/mail/vf-' : 'confirmation code';
      const body = `${start}${piece.repeat(Math.floor(250_000 / piece.length))}x`;
      for (const from of ['alert@uptimerobot.com', 'forwarding-noreply@google.com']) {
        readAlert(mail(from, 'Monitor is DOWN: x', body, 'text/html'), OURS);
        readAlert(mail(from, 'Monitor is DOWN: x', body), OURS);
      }
    }
    const { user, system } = process.cpuUsage(started);
    assert.ok((user + system) / 1e6 < 10);
  });

  it('keeps runs free for other sources when UptimeRobot mail floods in', async () => {
    const hosts = ['a', 'b', 'c', 'd', 'e'].map((name) => `${name}.example.test`);
    const env = fakeEnv({ SITE_HOSTS: hosts.join(' ') });
    const calls = stub(ok);
    for (const host of hosts) await send(robot('Monitor is DOWN: x', `https://${host}/`), env);
    assert.equal(calls.length, 4);
    assert.match(logs.at(-1)!, /daily_limit/);
    await send(email(), env);
    assert.equal(calls.length, 5);
  });

  it("logs the code Gmail sends before it will forward here, and starts nothing", async () => {
    const calls = stub(ok);
    const raw = mail(
      'Gmail Team <forwarding-noreply@google.com>',
      'Gmail Forwarding Confirmation',
      'someone has requested to forward mail.\nConfirmation code: 123456789',
    );
    await send(raw, fakeEnv());
    assert.equal(calls.length, 0);
    assert.match(logs[0]!, /forwarding_confirmation.*123456789/);
  });

  it('logs the link that confirms Gmail forwarding, never the one that cancels it', async () => {
    const calls = stub(ok);
    const raw = mail(
      'Gmail Team <forwarding-noreply@google.com>',
      '(Gmail Forwarding Confirmation - Receive Mail from someone@example.test',
      'To cancel: https://mail-settings.google.com/mail/uf-CANCEL\n' +
        'See https://support.google.com/mail/answer/10957\n' +
        'To confirm: https://mail-settings.google.com/mail/vf-CONFIRM-abc_1',
    );
    await send(raw, fakeEnv());
    assert.equal(calls.length, 0);
    assert.match(logs[0]!, /"link":"https:\/\/mail-settings\.google\.com\/mail\/vf-CONFIRM-abc_1"/);
    assert.doesNotMatch(logs[0]!, /uf-CANCEL/);
  });

  it('reads a confirmation link with an account number and drops the full stop after it', async () => {
    stub(ok);
    const from = 'Gmail Team <forwarding-noreply@google.com>';
    await send(mail(from, 'x', 'Open https://mail.google.com/mail/u/1/vf-abc.'), fakeEnv());
    assert.match(logs[0]!, /"link":"https:\/\/mail\.google\.com\/mail\/u\/1\/vf-abc"/);
    await send(mail(from, 'x', 'Open https://mail.google.com/mail/vf-a/../uf-b'), fakeEnv());
    assert.doesNotMatch(logs[1]!, /"link"/);
  });
});

describe('health emails from the apps', () => {
  const FROM = 'digest@mail.example.test';
  const health = (subject: string, from = FROM) =>
    [
      `Authentication-Results: ${PASS}`,
      `From: ${from}`,
      `Subject: ${subject}`,
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>Job failures: 3</p><p>Top spender someone@example.test</p>',
    ].join('\r\n');
  const env = () => fakeEnv({ HEALTH_FROM: FROM });

  it('starts a run when one found something, without the addresses in it', async () => {
    const calls = stub(ok);
    await send(health('[Showbook health] WARN — 2 warnings'), env());
    assert.equal(calls.length, 1);
    const { text } = JSON.parse(String(calls[0]!.init.body)) as { text: string };
    assert.match(text, /\[Showbook health\] WARN[^]*Job failures: 3/);
    assert.doesNotMatch(text, /someone@/);
  });

  it('starts nothing for a healthy one, another email, or another sender', async () => {
    const calls = stub(ok);
    await send(health('[VPT health] OK'), env());
    await send(health('Your shows this week'), env());
    await send(health('[VPT health] FAIL — 1 failing check', 'other@mail.example.test'), env());
    await send(health('[VPT health] FAIL — 1 failing check'), fakeEnv());
    assert.equal(calls.length, 0);
    assert.deepEqual(logs.map((line) => (JSON.parse(line) as { reason: string }).reason), ['healthy', 'not_health', 'from', 'from']);
  });

  it('counts them apart from alerts, with a limit of their own', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 1) });
    const calls = stub(ok);
    const limited = fakeEnv({ HEALTH_FROM: FROM, MAX_RUNS_PER_DAY: '1' });
    for (let i = 0; i < 5; i++) {
      await send(health('[VPT health] FAIL — 1 failing check'), limited);
      mock.timers.tick(61 * 60_000);
    }
    assert.equal(calls.length, 4);
    await send(email(), limited);
    assert.equal(calls.length, 5);
  });
});

describe('daily check of Tiny Transit and Pinpoints', () => {
  const NOW = Date.UTC(2027, 0, 1, 12, 15);
  const feeds = (muniTrips: string) => ({
    muniPositions: { status: 'ok' }, muniTrips: { status: muniTrips }, bart: { status: 'idle' },
  });
  const badge = (state: string) => new Response(`<svg><title>Some workflow - ${state}</title></svg>`);
  const logTable = (row: Record<string, number>) =>
    Response.json({ tables: [{ fields: Object.keys(row).map((name) => ({ name })), columns: Object.values(row).map((n) => [n]) }] });
  const quiet = { lines: 900, errors: 0, feed_ok: 150, feed_errors: 2, requests: 740, failed: 0 };
  const healthy: Record<string, (init?: RequestInit) => Response> = {
    'https://tiny-transit.ethanasm.me/': () => new Response('page'),
    'https://tiny-transit.ethanasm.me/api/health': () => Response.json({ status: 'ok', feeds: feeds('ok') }),
    'https://tiny-transit.ethanasm.me/api/static': () => new Response('{}'),
    'https://pinpoints.ethanasm.me/': () => new Response('page'),
    'https://pinpoints.ethanasm.me/data/app.json': () =>
      Response.json({ hotels: { built: '2026-12-28' }, flights: { built: '2026-12-22' }, trains: { built: '2026-12-30' } }),
    'axiom.co': () => logTable(quiet),
    'badge.svg': () => badge('passing'),
    'https://api.example.test/fire': ok,
  };

  async function check(changes: Record<string, (init?: RequestInit) => Response> = {}, overrides: Partial<Env> = {}) {
    logs = [];
    mock.restoreAll();
    mock.timers.reset();
    mock.timers.enable({ apis: ['Date'], now: NOW });
    mock.method(console, 'log', (line: string) => logs.push(line));
    const runs: string[] = [];
    // Changes first, so a more exact one wins.
    const answers = Object.entries({ ...changes, ...Object.fromEntries(Object.entries(healthy).filter(([key]) => !(key in changes))) });
    mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      if (url === 'https://api.example.test/fire') runs.push((JSON.parse(String(init.body)) as { text: string }).text);
      const answer = answers.find(([key]) => (key.startsWith('https://') ? url === key : url.includes(key)));
      return answer![1](init);
    });
    const mails: Array<{ from: { name: string; email: string }; to: string; subject: string; text: string }> = [];
    await handleSchedule(
      fakeEnv({
        HEALTH_TO: 'operator@example.test',
        HEALTH_SENDER: 'health@example.test',
        AXIOM_QUERY_TOKEN: 'query-token',
        EMAIL: { send: async (message) => mails.push(message) },
        ...overrides,
      }),
      0,
    );
    const mailFor = (app: string) => mails.find(({ subject }) => subject.startsWith(`[${app} health]`))!;
    return { runs, mails, transit: mailFor('Tiny Transit'), pinpoints: mailFor('Pinpoints') };
  }

  it('emails both and starts nothing when all is well', async () => {
    const { runs, mails, transit, pinpoints } = await check();
    assert.equal(mails.length, 2);
    assert.equal(transit.subject, '[Tiny Transit health] OK');
    assert.equal(transit.to, 'operator@example.test');
    assert.deepEqual(transit.from, { name: 'Tiny Transit', email: 'health@example.test' });
    assert.match(transit.text, /740 API requests, 0 failed; 152 reads of 511, 2 failed/);
    assert.match(transit.text, /None failing. Not in use right now: BART/);
    assert.equal(pinpoints.subject, '[Pinpoints health] OK');
    assert.match(pinpoints.text, /Flight data. From 2026-12-22, 10 days old/);
    assert.equal(runs.length, 0);
  });

  it('logs both results to Axiom, and tries a refused one again', async () => {
    const sent: Array<{ app: string; env: string; event: string; status: string; fields: Record<string, number> }> = [];
    let refused = 0;
    const answer = (init?: RequestInit) => {
      if (!refused++) return new Response('', { status: 503 });
      sent.push(...(JSON.parse(String(init!.body)) as typeof sent));
      return Response.json({ ingested: 1 });
    };
    const { runs, transit } = await check({ 'https://api.axiom.co/v1/datasets/apps-prod/ingest': answer }, { AXIOM_TOKEN: 'add-only' });
    assert.deepEqual(sent.map(({ app }) => app).sort(), ['pinpoints', 'tiny-transit']);
    for (const row of sent) {
      assert.equal(row.event, 'health.check.summary');
      assert.equal(row.env, 'production');
      assert.equal(row.status, 'ok');
      assert.equal(row.fields.fail, 0);
    }
    assert.equal(refused, 3);
    assert.equal(transit.subject, '[Tiny Transit health] OK');
    assert.equal(runs.length, 0);
    assert.doesNotMatch(logs.join('\n'), /health.log_failed/);
  });

  it('still emails when Axiom takes nothing, and says so in its own log', async () => {
    const { mails } = await check(
      { 'https://api.axiom.co/v1/datasets/apps-prod/ingest': () => new Response('', { status: 401 }) },
      { AXIOM_TOKEN: 'add-only' },
    );
    assert.equal(mails.length, 2);
    assert.equal(logs.filter((line) => line.includes('health.log_failed')).length, 2);
  });

  it('starts one run for the app that has a problem, worst first in the email', async () => {
    const { runs, transit, pinpoints } = await check({
      'https://tiny-transit.ethanasm.me/': () => new Response('', { status: 502 }),
      'https://tiny-transit.ethanasm.me/api/health': () => Response.json({ status: 'degraded', feeds: feeds('failing') }),
    });
    assert.equal(transit.subject, '[Tiny Transit health] FAIL — 1 failing check');
    assert.match(transit.text, /^Failing: Website. Answered 502[^\n]*\nNeeds a look: Live feeds. [^\n]*: Muni predictions\n/);
    assert.equal(pinpoints.subject, '[Pinpoints health] OK');
    assert.equal(runs.length, 1);
    assert.match(runs[0]!, /Tiny Transit health/);
  });

  it('warns about old data, a failed workflow and bad logs', async () => {
    const { transit, pinpoints } = await check({
      'https://pinpoints.ethanasm.me/data/app.json': () =>
        Response.json({ hotels: { built: '2026-12-20' }, flights: { built: '2026-12-22' }, trains: { built: '2026-12-30' } }),
      'trains.yml/badge.svg': () => badge('failing'),
      'axiom.co': () => logTable({ ...quiet, feed_ok: 20, feed_errors: 130 }),
    });
    assert.equal(pinpoints.subject, '[Pinpoints health] WARN — 2 warnings');
    assert.match(pinpoints.text, /Hotel data. From 2026-12-20, 12 days old/);
    assert.match(pinpoints.text, /Last run failed \(trains.yml\)/);
    assert.equal(transit.subject, '[Tiny Transit health] WARN — 1 warning');
  });

  it('fails when data is missing or an answer is not what it should be', async () => {
    const { transit, pinpoints } = await check({
      'https://pinpoints.ethanasm.me/data/app.json': () => Response.json({ hotels: { built: '2026-12-28' }, flights: {} }),
      'https://tiny-transit.ethanasm.me/api/health': () => new Response('<html>'),
    });
    assert.match(pinpoints.subject, /FAIL — 2/);
    assert.match(transit.text, /own health check didn't answer/);
  });

  it('says what it could not check instead of calling it fine', async () => {
    const { transit } = await check(
      { 'badge.svg': () => new Response('', { status: 429 }) },
      { AXIOM_QUERY_TOKEN: undefined },
    );
    assert.equal(transit.subject, '[Tiny Transit health] OK');
    assert.match(transit.text, /Not checked: Logs[^\n]*AXIOM_QUERY_TOKEN/);
    assert.match(transit.text, /Not checked: Deploy[^\n]*429/);
    const { transit: broken } = await check({ 'axiom.co': () => Response.json({ tables: [] }) });
    assert.match(broken.text, /Not checked: Logs/);
  });

  it('leaves a line in the logs every day, so that none at all is worth a look', async () => {
    let asked = 0;
    const { transit } = await check({
      'https://tiny-transit.ethanasm.me/api/static': () => { asked++; return new Response('', { status: 503 }); },
      'axiom.co': () => logTable({ lines: 0, errors: 0, feed_ok: 0, feed_errors: 0, requests: 0, failed: 0 }),
    });
    assert.equal(asked, 1);
    assert.equal(transit.subject, '[Tiny Transit health] WARN — 1 warning');
    assert.match(transit.text, /No log lines at all/);
  });

  it("watches both of Pinpoints' deploys", async () => {
    const { pinpoints } = await check({ 'pinpoints/actions/workflows/deploy-worker.yml/badge.svg': () => badge('failing') });
    assert.equal(pinpoints.subject, '[Pinpoints health] WARN — 1 warning');
    assert.match(pinpoints.text, /Needs a look: Deploy to Cloudflare/);
    assert.match(pinpoints.text, /Fine: Deploy to GitHub Pages/);
  });

  it('starts the run even when the email fails, and logs no address', async () => {
    const down = { 'https://pinpoints.ethanasm.me/': () => new Response('', { status: 500 }) };
    const { runs } = await check(down, {
      EMAIL: { send: async () => { throw Object.assign(new Error('operator@example.test is not verified'), { code: 'E_RECIPIENT_NOT_ALLOWED' }); } },
    });
    assert.equal(runs.length, 1);
    assert.match(logs.join('\n'), /health.email_failed[^\n]*E_RECIPIENT_NOT_ALLOWED/);
    assert.doesNotMatch(logs.join('\n'), /operator@/);
  });
});

describe('dmarcPassed', () => {
  const check = (...values: string[]) =>
    dmarcPassed(values.map((value) => ['authentication-results', value]));

  it('accepts a pass, with or without details', () => {
    assert.equal(check(PASS), true);
    assert.equal(
      check('mx.cloudflare.net 1; dkim=pass header.d=x (a (b)); dmarc=pass (p=QUARANTINE) header.from=axiom.co policy.dmarc=quarantine'),
      true,
    );
  });

  it('reads only the first field, and nothing the sender could have written', () => {
    for (const values of [
      ['mx.cloudflare.net; dmarc=fail', PASS],
      ['evil.test; dmarc=pass'],
      ['evil.test; dmarc=pass', PASS],
      ['mx.cloudflare.net; spf=pass; dkim=pass'],
      ['mx.cloudflare.net; dmarc=fail; spf=pass smtp.mailfrom=x; dmarc=pass'],
      ['mx.cloudflare.net; spf=fail smtp.mailfrom="x; dmarc=pass"'],
      ['mx.cloudflare.net; spf=fail (x; dmarc=pass)'],
      ['mx.cloudflare.net; dmarc=passable'],
      [
        'mx.cloudflare.net; dkim=fail header.s=a"b; dmarc=fail header.from=mail.axiom.co; spf=fail smtp.mailfrom="; dmarc=pass "@evil.test',
      ],
    ]) {
      assert.equal(check(...values), false, values.join(' | '));
    }
  });
});

describe('alert Worker', () => {
  it('starts a run with the alert text', async () => {
    const calls = stub(ok);
    await send(email(), fakeEnv());
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, 'https://api.example.test/fire');
    const headers = new Headers(calls[0]!.init.headers);
    assert.equal(headers.get('authorization'), 'Bearer token');
    assert.ok(headers.get('anthropic-version'));
    const { text } = JSON.parse(String(calls[0]!.init.body)) as { text: string };
    assert.match(text, /service: showbook/);
    assert.doesNotMatch(logs.join('\n'), /token|api\.example/);
  });

  it('drops anything else without failing', async () => {
    const calls = stub(ok);
    await send(email({ auth: ['mx.cloudflare.net; dmarc=fail'] }), fakeEnv());
    await send(email(), fakeEnv(), 10_000_000);
    assert.equal(calls.length, 0);
    assert.match(logs[0]!, /dmarc/);
    assert.match(logs[1]!, /too_large/);
  });

  it('starts one run per alert within the cooldown, then again after it', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
    const calls = stub(ok);
    const env = fakeEnv();
    await send(email(), env);
    await send(email({ value: '300' }), env);
    assert.equal(calls.length, 1);
    await send(email({ state: 'entered an alert state with the following message: other' }), env);
    assert.equal(calls.length, 2);
    mock.timers.tick(60 * 60_000);
    await send(email(), env);
    assert.equal(calls.length, 3);
  });

  it('stops at the daily limit and starts over the next day', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
    const calls = stub(ok);
    const env = fakeEnv({ MAX_RUNS_PER_DAY: '2' });
    const other = (name: string) =>
      email({ state: `entered an alert state with the following message: ${name}` });
    for (const name of ['a', 'b', 'c']) await send(other(name), env);
    assert.equal(calls.length, 2);
    assert.match(logs.at(-1)!, /daily_limit/);
    mock.timers.tick(86_400_000);
    await send(other('c'), env);
    assert.equal(calls.length, 3);
  });

  it('raises when the run was refused, and lets the redelivery through', async () => {
    const env = fakeEnv({ MAX_RUNS_PER_DAY: '1' });
    for (const status of [401, 429, 503]) {
      stub(() => new Response('{}', { status }));
      await assert.rejects(send(email(), env), new RegExp(String(status)));
      mock.restoreAll();
    }
    stub(() => Promise.reject(new TypeError('fetch failed')));
    await assert.rejects(send(email(), env), /fetch failed/);
    mock.restoreAll();
    const calls = stub(ok);
    await send(email(), env);
    assert.equal(calls.length, 1);
  });

  it('lets the redelivery through when the claim could not be released', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
    const real = new AlertGate({ storage: fakeStorage() });
    let broken = true;
    const env = fakeEnv({
      gate: {
        fetch: async (request) => {
          const { action } = (await request.clone().json()) as { action: string };
          if (broken && action === 'release') throw new Error('gate down');
          return real.fetch(request);
        },
      },
    });
    stub(() => new Response('{}', { status: 503 }));
    await assert.rejects(send(email(), env), /gate down/);
    assert.match(logs.at(-1)!, /fire_failed.*503/);
    broken = false;
    mock.restoreAll();
    const calls = stub(ok);
    await assert.rejects(send(email(), env), /already being handled/);
    assert.equal(calls.length, 0);
    mock.timers.tick(120_000);
    await send(email(), env);
    assert.equal(calls.length, 1);
  });

  it('accepts the mail when only the confirmation fails, since the run started', async () => {
    const real = new AlertGate({ storage: fakeStorage() });
    const gate = {
      fetch: async (request: Request) => {
        const { action } = (await request.clone().json()) as { action: string };
        if (action === 'confirm') throw new Error('gate down');
        return real.fetch(request);
      },
    };
    const timeout = () => Promise.reject(new DOMException('timed out', 'TimeoutError'));
    for (const respond of [ok, timeout]) {
      const calls = stub(respond);
      const name = respond === ok ? 'a' : 'b';
      await send(
        email({ state: `entered an alert state with the following message: ${name}` }),
        fakeEnv({ gate }),
      );
      assert.equal(calls.length, 1);
      assert.match(logs.at(-1)!, /confirm_failed/);
      mock.restoreAll();
    }
  });

  it('takes a released run off the day it was counted on', async () => {
    const gate = new AlertGate({ storage: fakeStorage() });
    const ask = async (action: string, key: string, now: number) => {
      const body = JSON.stringify({ action, key, now, cooldownMs: 1, maxPerDay: 1 });
      const response = await gate.fetch(new Request('https://gate/', { method: 'POST', body }));
      return ((await response.json()) as { result: string }).result;
    };
    const midnight = 86_400_000 * 20_000;
    assert.equal(await ask('claim', 'a', midnight - 1000), 'claimed');
    assert.equal(await ask('claim', 'b', midnight + 1000), 'claimed');
    await ask('release', 'a', midnight + 2000);
    assert.equal(await ask('claim', 'c', midnight + 3000), 'daily_limit');
  });

  it('does not try again after a timeout, since the run may have started', async () => {
    stub(() => Promise.reject(new DOMException('timed out', 'TimeoutError')));
    const env = fakeEnv();
    await send(email(), env);
    mock.restoreAll();
    const calls = stub(ok);
    await send(email(), env);
    assert.equal(calls.length, 0);
  });
});
