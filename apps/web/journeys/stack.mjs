/**
 * The journey stack: the built app, its job worker and its own Postgres
 * database, behind the fault proxy. See docs/specs/journey-tests.md.
 *
 *   node journeys/stack.mjs            reset, seed, start, stay up until Ctrl-C
 *   node journeys/stack.mjs token <persona>   print a session for an account
 *   node journeys/stack.mjs clock <offset>    move the server's time, e.g. +3h, -1d, 0
 *   node journeys/stack.mjs run <job>         run a job in the worker and wait for it
 *   node journeys/stack.mjs fault <mode> <procedure> [times]
 *   node journeys/stack.mjs signin-as <persona>   who the iPhone app signs in as next
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, createHmac, generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { startFaultProxy } from './fault-proxy.mjs';
import { JOURNEY_SECRET, mintSession, PERSONAS } from './personas.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.dirname(here);
const repo = path.resolve(webDir, '../..');

const DATABASE = 'showbook_journey';
const adminUrl = process.env.JOURNEY_POSTGRES_URL ?? 'postgresql://showbook:showbook_dev@localhost:5433/showbook';
export const proxyPort = Number(process.env.JOURNEY_PORT ?? 3014);
const appPort = proxyPort + 100;
/** Where a test can stand in for Apple's push service. */
export const apnsPort = proxyPort + 200;
export const baseUrl = `http://localhost:${proxyPort}`;

export const databaseUrl = (() => {
  const url = new URL(adminUrl);
  // Everything in this database is dropped on each start, so it has to be a
  // local one with the journey's own name.
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error(`[journey] refusing a database that isn't on this machine: ${url.hostname}`);
  }
  url.pathname = `/${DATABASE}`;
  return url.toString();
})();

const stateDir = path.join(webDir, 'test-results', 'journey-stack');
export const ledgerPath = path.join(stateDir, 'outside-calls.jsonl');
const clockPath = path.join(stateDir, 'clock-offset');
const modelPath = path.join(stateDir, 'model-answer.json');
const sellerPath = path.join(stateDir, 'seller-listings.json');
const MAIL_SECRET = 'journey-mail-secret-0123456789abcdef';

function step(command, args, extra = {}) {
  const result = spawnSync(command, args, {
    cwd: repo,
    env: { ...process.env, DATABASE_URL: databaseUrl, ...extra },
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`[journey] ${command} ${args.join(' ')} failed\n${result.stdout}\n${result.stderr}`);
}

export async function resetDatabase() {
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE ${DATABASE}`);
  } finally {
    await admin.end();
  }
  step('pnpm', ['--filter', '@showbook/db', 'drizzle-kit', 'migrate']);
  step('pnpm', ['--filter', '@showbook/jobs', 'bootstrap-pgboss']);
}

/** The database goes away for a while, as in a restart, and comes back. */
export async function loseDatabase(ms) {
  const admin = postgres(adminUrl, { max: 1 });
  try {
    await admin.unsafe(`ALTER DATABASE ${DATABASE} ALLOW_CONNECTIONS false`);
    await admin`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ${DATABASE}`;
    await new Promise((resolve) => setTimeout(resolve, ms));
  } finally {
    await admin.unsafe(`ALTER DATABASE ${DATABASE} ALLOW_CONNECTIONS true`);
    await admin.end();
  }
}

/** Only the starting world. Every later change goes through the app. */
export async function seedPersonas() {
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    for (const { id, email, name } of Object.values(PERSONAS)) {
      await sql`INSERT INTO users (id, email, name, spotify_enabled) VALUES (${id}, ${email}, ${name}, false)
        ON CONFLICT (id) DO NOTHING`;
      await sql`INSERT INTO user_preferences (user_id, completed_onboarding_at) VALUES (${id}, now())
        ON CONFLICT (user_id) DO NOTHING`;
    }
    // Pretend purchases, which only a server in billing test mode looks at.
    const purchases = [
      { persona: 'pro_user', store: 'stripe', product: 'showbook_monthly', days: 30 },
      { persona: 'other_user', store: 'stripe', product: 'showbook_monthly', days: 30 },
      { persona: 'legacy_user', store: 'app_store', product: 'showbook_yearly', days: 300 },
      { persona: 'expired_user', store: 'stripe', product: 'showbook_monthly', days: -3 },
      { persona: 'refunded_user', store: 'stripe', product: 'showbook_yearly', days: -1, refunded: ['sub_journey'] },
    ];
    for (const { persona, store, product, days, refunded = [] } of purchases) {
      await sql`INSERT INTO user_subscriptions
          (user_id, store, sandbox, product_id, period_started_at, expires_at, will_renew, refunded_ids)
        VALUES (${PERSONAS[persona].id}, ${store}, true, ${product}, now() - interval '30 days',
          now() + ${days} * interval '1 day', ${days > 0}, ${refunded})
        ON CONFLICT DO NOTHING`;
    }
  } finally {
    await sql.end();
  }
}

const madeUpKey = () => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });

export async function startStack() {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(ledgerPath, '');
  writeFileSync(clockPath, '0');
  writeFileSync(modelPath, '');
  writeFileSync(sellerPath, '');
  await resetDatabase();
  await seedPersonas();

  const app = spawn('pnpm', ['exec', 'next', 'start', '--port', String(appPort), '--hostname', '127.0.0.1'], {
    cwd: webDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LANG: process.env.LANG,
      NODE_ENV: 'production',
      APP_STAGE: 'qa',
      APP_REVISION: 'journey',
      // Not the reader's zone by accident: production runs in UTC.
      TZ: 'UTC',
      DATABASE_URL: databaseUrl,
      AUTH_SECRET: JOURNEY_SECRET,
      NEXTAUTH_SECRET: JOURNEY_SECRET,
      NEXTAUTH_URL: baseUrl,
      // Marks a test deployment. The /api/test routes stay closed: they
      // also want the database to be showbook_e2e.
      ENABLE_TEST_ROUTES: '1',
      MEDIA_STORAGE_MODE: 'local',
      TOKEN_KEY: '0'.repeat(64),
      // Made up, so that a paid call is attempted, answered here and counted
      // instead of being skipped for want of a key.
      TICKETMASTER_API_KEY: 'journey',
      GOOGLE_PLACES_API_KEY: 'journey',
      SETLISTFM_API_KEY: 'journey',
      GROQ_API_KEY: 'journey',
      APNS_KEY_ID: 'JOURNEY',
      APNS_TEAM_ID: 'JOURNEY',
      APNS_PRIVATE_KEY: madeUpKey(),
      APNS_ORIGIN: `http://localhost:${apnsPort}`,
      APPLE_TEAM_ID: 'JOURNEY',
      WEATHERKIT_SERVICE_ID: 'journey.weather',
      WEATHERKIT_KEY_ID: 'JOURNEY',
      WEATHERKIT_PRIVATE_KEY: madeUpKey(),
      WIKIDATA_ENRICHMENT_DISABLED: '1',
      // Off on the live site until it is switched on there.
      VENUE_SHOWS: 'on',
      SCHEDULE_CHANGES: 'on',
      VENUE_PILOT: 'sf-playhouse',
      SHOW_ALERTS: 'on',
      NODE_OPTIONS: `--require ${path.join(here, 'preload.cjs')}`,
      JOURNEY_LEDGER: ledgerPath,
      JOURNEY_CLOCK: clockPath,
      JOURNEY_MODEL: modelPath,
      JOURNEY_SELLER: sellerPath,
      INBOUND_EMAIL_DOMAIN: 'in.journey.test',
      INBOUND_EMAIL_SECRET: MAIL_SECRET,
      EMAIL_UPDATES: 'on',
      ...(process.env.JOURNEY_PLANS === '1' && {
        BILLING_MODE: 'test',
        ACCESS_POLICY: 'enforce',
        BILLING_FREE_EMAILS: PERSONAS.lifetime_user.email,
      }),
      ...(process.env.JOURNEY_APP_ENV ? JSON.parse(process.env.JOURNEY_APP_ENV) : {}),
    },
  });
  let output = '';
  for (const stream of [app.stdout, app.stderr]) {
    stream.on('data', (chunk) => {
      output += chunk;
      writeFileSync(path.join(stateDir, 'server.log'), output);
    });
  }
  const proxy = await startFaultProxy({ port: proxyPort, target: appPort });
  const stop = async () => {
    proxy.closeAllConnections();
    await new Promise((resolve) => proxy.close(resolve));
    if (app.exitCode === null) {
      const gone = new Promise((resolve) => app.once('exit', resolve));
      process.kill(-app.pid, 'SIGTERM');
      await gone;
    }
  };

  const deadline = performance.now() + 120_000;
  for (;;) {
    const ready = await fetch(`http://127.0.0.1:${appPort}/api/health/ready`).catch(() => null);
    if (ready?.ok) break;
    if (app.exitCode !== null || performance.now() > deadline) {
      await stop();
      throw new Error(`[journey] the server did not start\n${output.slice(-4000)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { stop };
}

// ---------------------------------------------------------------------------
// Controls, usable from a test, the command line or an iPhone run's shell
// ---------------------------------------------------------------------------

const UNITS = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export async function setClock(offset) {
  const match = /^([+-]?\d+(?:\.\d+)?)(ms|s|m|h|d)?$/.exec(String(offset));
  if (!match) throw new Error(`[journey] not an offset: ${offset}`);
  writeFileSync(clockPath, String(Number(match[1]) * UNITS[match[2] ?? 'ms']));
  // The server rereads it every 100 ms.
  await new Promise((resolve) => setTimeout(resolve, 250));
}

/**
 * Opens a page and waits until React has put its late parts in place. Until
 * then a part is there twice, once hidden, and a locator finds both.
 */
export async function openPage(page, path) {
  await page.goto(path);
  await page.waitForFunction(() => !document.querySelector('div[hidden][id^="S:"]'));
}

/** Outside calls the server tried, oldest first. */
export function outsideCalls() {
  return readFileSync(ledgerPath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

/** What the AI model answers from now on, or `down`. Null: it refuses, as it does at the start. */
export function modelAnswers(answer) {
  writeFileSync(modelPath, answer === 'down' ? answer : answer ? JSON.stringify(answer) : '');
}

/** What Ticketmaster lists from now on, as its own events. */
export function sellerLists(events) {
  writeFileSync(sellerPath, JSON.stringify(events));
}

/** An email arriving at the server, signed the way the mail Worker signs it. */
export async function deliverEmail(recipient, { subject, body, id = randomUUID() }) {
  const raw = [
    'From: Box Office <orders@tickets.test>', 'To: fan@journey.test', `Subject: ${subject}`,
    `Message-ID: <${id}@tickets.test>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', body,
  ].join('\r\n');
  const timestamp = String(Math.floor(Date.now() / 1000));
  const hash = createHash('sha256').update(raw).digest('hex');
  const signature = createHmac('sha256', MAIL_SECRET).update(`${timestamp}.${recipient}.${hash}`).digest('hex');
  const res = await fetch(`${baseUrl}/api/inbound-email`, {
    method: 'POST',
    headers: {
      'content-type': 'message/rfc822',
      'x-showbook-recipient': recipient,
      'x-showbook-timestamp': timestamp,
      'x-showbook-signature': signature,
    },
    body: raw,
  });
  return { status: res.status, ...(await res.json()) };
}

export async function setFault(mode, procedure, times = 1) {
  const res = await fetch(`${baseUrl}/__journey/fault`, {
    method: 'POST',
    body: JSON.stringify({ mode, procedure, times }),
  });
  if (!res.ok) throw new Error(`[journey] fault refused: ${await res.text()}`);
}

export async function faultLog() {
  return (await fetch(`${baseUrl}/__journey/log`)).json();
}

/** Puts a job on its real queue and waits for the app's own worker to finish it. */
export async function runJob(name, data = {}) {
  const { PgBoss } = createRequire(path.join(repo, 'packages/jobs/package.json'))('pg-boss');
  const boss = new PgBoss({ connectionString: databaseUrl, supervise: false, schedule: false, migrate: false });
  boss.on('error', () => {});
  await boss.start();
  try {
    const deadline = performance.now() + 60_000;
    let id;
    // null while the schedule's own run is still waiting to start.
    while (!(id = await boss.send(name, data))) {
      if (performance.now() > deadline) throw new Error(`[journey] ${name} was not queued (one is already waiting)`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    for (;;) {
      const job = await boss.getJobById(name, id);
      if (job && ['completed', 'failed', 'cancelled'].includes(job.state)) return { state: job.state, output: job.output };
      if (performance.now() > deadline) throw new Error(`[journey] ${name} is still ${job?.state}`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  } finally {
    await boss.stop({ graceful: false });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command = 'start', ...args] = process.argv.slice(2);
  if (command === 'start') {
    const { stop } = await startStack();
    console.log(`[journey] ready at ${baseUrl}`);
    const quit = () => void stop().then(() => process.exit(0));
    process.once('SIGINT', quit);
    process.once('SIGTERM', quit);
  } else if (command === 'token') {
    const persona = PERSONAS[args[0]];
    if (!persona) throw new Error(`[journey] no such account; one of ${Object.keys(PERSONAS).join(', ')}`);
    console.log(await mintSession(persona, { days: 365 }));
  } else if (command === 'clock') await setClock(args[0]);
  else if (command === 'run') console.log(JSON.stringify(await runJob(args[0])));
  else if (command === 'fault') await setFault(args[0], args[1], args[2] ? Number(args[2]) : 1);
  else if (command === 'signin-as') {
    const answer = await fetch(`${baseUrl}/__journey/session`, { method: 'POST', body: JSON.stringify({ persona: args[0] }) });
    console.log((await answer.json()).user.email);
  } else throw new Error(`[journey] unknown command ${command}`);
}
