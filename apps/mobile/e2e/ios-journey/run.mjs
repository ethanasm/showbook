/**
 * 00A, 00C and 00G on an iPhone simulator, against the real server, Postgres
 * and job worker (apps/web/journeys). Nothing it accepts comes from the app's
 * own word: saves and registrations are looked up in the database.
 *
 *   node e2e/ios-journey/run.mjs <showbook-app.tgz>
 *
 * Needs a Mac, `pnpm build`, a local Postgres (JOURNEY_POSTGRES_URL), Maestro
 * and Chrome. docs/specs/journey-tests.md has the whole list.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http2';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The port the app is built for. The stack reads it when it loads.
process.env.JOURNEY_PORT = '3004';
const journeys = new URL('../../../web/journeys/', import.meta.url);
const { apnsPort, baseUrl, runJob, startStack } = await import(new URL('stack.mjs', journeys).href);
const { assertSavedOnce, queuedPush, queuePushFor, registeredPhones, storedShows } = await import(new URL('observe.mjs', journeys).href);
const { mintSession, PERSONAS, SESSION_COOKIE } = await import(new URL('personas.mjs', journeys).href);

const here = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE = 'me.ethanasm.showbook';
const WORDS = 'A show changed';
const shots = '/tmp/shots';
mkdirSync(shots, { recursive: true });

const a = PERSONAS.pro_user;
const b = PERSONAS.other_user;
const tag = randomUUID().slice(0, 6);
const typed = { headliner: `Simulator Act ${tag}`, venue: `Simulator Room ${tag}`, date: '2027-09-17' };
const seat = `ROW Q ${tag}`;
const notes = `Edited on the website ${tag}`;

const simctl = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8' });

function bootSimulator() {
  const { devices } = JSON.parse(simctl('list', 'devices', 'available', '-j'));
  const phones = Object.entries(devices)
    .filter(([runtime]) => /iOS-26-\d+$/.test(runtime))
    .sort(([x], [y]) => Number(y.split('-').pop()) - Number(x.split('-').pop()))
    .flatMap(([, list]) => list)
    .filter((device) => /^iPhone \d/.test(device.name));
  assert.ok(phones.length, 'No iPhone simulator with iOS 26');
  const { udid, name } = phones[0];
  console.log(`[ios] ${name} ${udid}`);
  simctl('bootstatus', udid, '-b');
  return udid;
}

let udid;
function maestro(flow, env = {}) {
  const values = { HEADLINER: typed.headliner, VENUE: typed.venue, DATE: typed.date, SEAT: seat, NOTES: notes, WORDS, ...env };
  const args = ['--device', udid, 'test', '--debug-output', '/tmp/maestro', '--test-output-dir', shots];
  for (const [key, value] of Object.entries(values)) args.push('-e', `${key}=${value}`);
  console.log(`[ios] ${flow}`);
  return new Promise((resolve, reject) => {
    const run = spawn('maestro', [...args, path.join(here, flow)], {
      stdio: 'inherit',
      env: { ...process.env, MAESTRO_DRIVER_STARTUP_TIMEOUT: '180000' },
    });
    run.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${flow} failed`))));
  });
}

async function until(what, check, ms = 120_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await check()) return;
    if (Date.now() > deadline) throw new Error(`Never happened: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

const signInAs = (persona) =>
  fetch(`${baseUrl}/__journey/session`, { method: 'POST', body: JSON.stringify({ persona: persona.key }) });

async function call(persona, procedure, json) {
  const answer = await fetch(`${baseUrl}/api/trpc/${procedure}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${await mintSession(persona)}` },
    body: JSON.stringify({ json }),
  });
  assert.equal(answer.status, 200, `${procedure}: ${await answer.text()}`);
}

/**
 * A ticketed show whose doors open in 45 minutes, somewhere the day has hours
 * left whenever this runs. The simulator's clock can't be moved.
 */
async function showTonight() {
  const places = { 'America/Los_Angeles': [34.05, -118.24], 'Europe/London': [51.5, -0.12], 'Asia/Tokyo': [35.68, 139.69] };
  const at = (timeZone, minutes) =>
    new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(Date.now() + minutes * 60_000)).split(' ');
  const hour = (timeZone) => Number(at(timeZone, 0)[1].slice(0, 2));
  const timeZone = Object.keys(places).find((name) => hour(name) >= 9 && hour(name) < 20);
  const [lat, lng] = places[timeZone];
  const [date] = at(timeZone, 0);
  const id = randomUUID();
  await call(a, 'shows.create', {
    id, kind: 'concert', headliner: { name: 'Golden Hour' }, venue: { name: 'Greek Theatre', city: 'Berkeley', country: 'US', lat, lng },
    date, hasTickets: true, seat: 'Sec C · Row 9 · 14-15', ticketUrl: 'https://tickets.example/1',
  });
  // The app says what the plan was, or the server refuses a second one.
  let was = {};
  const plan = async (...minutes) => {
    const [start, doors, ends] = minutes.map((later) => at(timeZone, later)[1]);
    const next = { start, doors, ends, entrance: null, entryNotes: null };
    await call(a, 'shows.setPlan', { showId: id, forDate: date, ...next, was });
    was = next;
  };
  await plan(75, 45, 220);
  return { id, ended: () => plan(-120, -150, -5) };
}

/** Opens the show on the website as its owner and changes the notes there. */
async function editOnTheWebsite(showId) {
  const { createRequire } = await import('node:module');
  const { chromium } = createRequire(new URL('package.json', journeys))('@playwright/test');
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  try {
    const context = await browser.newContext({ baseURL: baseUrl });
    await context.addCookies([{ name: SESSION_COOKIE, value: await mintSession(a), url: baseUrl, httpOnly: true, sameSite: 'Lax' }]);
    const page = await context.newPage();
    await page.goto(`/shows/${showId}`);
    await page.getByRole('heading', { name: typed.headliner }).first().waitFor();
    await page.getByRole('tab', { name: 'Notes' }).click();
    await page.getByRole('textbox', { name: 'Show notes' }).fill(notes);
    await until('the website saved the notes', async () => (await storedShows(a))[0]?.notes === notes);
    await page.screenshot({ path: `${shots}/website.png` });
  } finally {
    await browser.close();
  }
}

/** Shows a notification on the simulator, which can't receive Apple's own. */
function present(payload) {
  const file = '/tmp/push.json';
  writeFileSync(file, payload);
  simctl('push', udid, BUNDLE, file);
}

// Apple's side of the connection. It only answers: putting a notification on the
// simulator can take longer than the 10 seconds the worker waits for Apple.
const delivered = [];
const apple = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    delivered.push(body);
    res.writeHead(200);
    res.end();
  });
});

const only = process.env.ONLY;
const step = async (name, run) => {
  if (only && !only.split(',').includes(name)) return;
  const from = Date.now();
  await run();
  console.log(`[ios] PASS ${name} (${Math.round((Date.now() - from) / 1000)} s)`);
};

await new Promise((resolve) => apple.listen(apnsPort, '127.0.0.1', resolve));
const stack = await startStack();
let stopped = false;
const stopStack = async () => {
  if (!stopped) await stack.stop();
  stopped = true;
};

try {
  udid = bootSimulator();
  execFileSync('tar', ['-xzf', process.argv[2], '-C', '/tmp']);
  simctl('install', udid, '/tmp/Showbook.app');

  let show;
  await step('00A saved on the iPhone', async () => {
    await signInAs(a);
    await maestro('1-save.yaml');
    show = await assertSavedOnce(a, typed);
  });
  await step('00A edited on the website, read again on the iPhone', async () => {
    await call(a, 'shows.updateState', { showId: show.id, newState: 'ticketed', seat });
    await editOnTheWebsite(show.id);
    await maestro('2-reopen.yaml');
  });
  await step('00G the widget updates', () => maestro('7-widget.yaml'));
  await step('03C the Live Activity starts with the show, hides its details and ends', async () => {
    const tonight = await showTonight();
    await maestro('8-live.yaml', { SHOW_ID: tonight.id });
    await tonight.ended();
    await maestro('9-live-ended.yaml', { SHOW_ID: tonight.id });
  });
  await step('00G a notification opens its show from a cold start', async () => {
    const phones = await registeredPhones(a);
    assert.equal(phones.length, 1, 'the app did not register the phone');
    console.log(`[ios] the simulator ${phones[0].token ? 'gave a push address' : 'has no push address, so the test gives it one'}`);
    if (!phones[0].token) {
      await call(a, 'push.register', { installationId: phones[0].installation_id, token: 'ab'.repeat(32), sandbox: true });
    }
    // The home screen names the act too. It shows only the next show's seat, and the evening above comes before this one.
    const opening = maestro('3-notification.yaml', { LANDS_ON: `.*${seat}.*`, SHOT: '5-opened' });
    await new Promise((resolve) => setTimeout(resolve, 25_000));
    const id = await queuePushFor(a, show.id);
    await runJob('push/deliver');
    // The worker's own every-minute run can be the one that sends it.
    await until('the notification was sent', async () => (await queuedPush(id)).status === 'done');
    assert.equal(delivered.length, 1);
    present(delivered[0]);
    // A banner goes away after a few seconds, and Maestro may still be starting.
    const again = setInterval(() => present(delivered[0]), 8_000);
    await opening.finally(() => clearInterval(again));
    assert.ok(!delivered[0].includes(tag), 'the notification names the show');
  });
  await step('00C signing out takes the phone off the account', async () => {
    await maestro('4-sign-out.yaml');
    await until('the phone left the account', async () => (await registeredPhones(a)).length === 0);
    const id = await queuePushFor(a, show.id);
    await runJob('push/deliver');
    await until('the notification was dropped', async () => (await queuedPush(id)).status === 'skipped');
    assert.equal((await queuedPush(id)).reason, 'no_device');
  });
  await step('00C the next person learns nothing from an old notification', async () => {
    // As if one had been on its way during sign-out.
    const opening = maestro('3-notification.yaml', { LANDS_ON: 'Sign in with Google', SHOT: '6-signed-out' });
    const again = setInterval(() => present(delivered[0]), 8_000);
    await opening.finally(() => clearInterval(again));
    await signInAs(b);
    await maestro('5-other-account.yaml');
  });
  await step('00C nor offline', async () => {
    await stopStack();
    await maestro('6-offline.yaml', { SHOW_ID: show.id });
  });
} finally {
  await stopStack();
  apple.close();
  // The flows tap a tab again when another one opened. Nobody knows why it does.
  for (const file of readdirSync(shots, { recursive: true }).filter((name) => /wrong-tab-.*\.png$/.test(name))) {
    console.log(`::warning::A tap on a tab opened another one: ${file}`);
  }
}
process.exit(0);
