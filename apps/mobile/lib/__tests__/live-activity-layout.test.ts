import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { livePlan, nextLivePlan, type LiveShow } from '@showbook/shared';
import ts from 'typescript';
import type { LiveActivityNative } from '../live-activity/native-types';
import { createLiveSession } from '../live-activity/session';

/**
 * What the iPhone draws, with the widget packages played by the test: they
 * aren't installed here. The layout runs on its own, as iOS runs it, so using
 * anything from outside it fails.
 */
type Node = { type: string; props: Record<string, unknown> };
const names = [
  'HStack', 'Image', 'Link', 'Spacer', 'Text', 'VStack', 'background', 'font', 'foregroundStyle', 'frame', 'kerning', 'lineLimit',
  'minimumScaleFactor', 'monospacedDigit', 'multilineTextAlignment', 'padding', 'shapes',
];
const source = readFileSync(new URL('../../native-preview/live-activity.tsx', import.meta.url), 'utf8');
const start = source.indexOf("('ShowDay', ") + "('ShowDay', ".length;
const layoutSource = source.slice(start, source.indexOf('\n});', start) + 2);
const code = ts.transpileModule(`exports.layout = ${layoutSource}`, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: 'h' },
}).outputText;
const h = (type: string, props: object | null, ...children: unknown[]): Node => ({ type, props: { ...props, children: children.flat() } });
const made = {} as { layout: (props: object, env: { isStale?: boolean }) => Record<string, Node> };
const shapes = { capsule: () => ({}), roundedRectangle: () => ({}) };
new Function('exports', 'h', ...names, code)(made, h, ...names.map((name) => (name === 'shapes' ? shapes : /^[A-Z]/.test(name) ? name : () => ({}))));

const words = (node: unknown): string[] => {
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  const { props } = (node ?? {}) as Partial<Node>;
  if (!props) return [];
  const range = props.timerInterval as { upper: Date } | undefined;
  return [...(range ? ['timer'] : []), ...(props.children as unknown[]).flatMap(words)].filter(Boolean);
};

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const show: LiveShow = {
  id: 'a', title: 'Golden Hour', state: 'ticketed', kind: 'concert', date: '2027-02-20', venue: { name: 'Greek Theatre', city: 'Berkeley' },
  seat: 'Row 9', ticketUrl: 'https://tickets.example.com/1',
  clock: {
    zone: 'PT', timeZone: 'America/Los_Angeles', start: '19:00', doors: '18:30', ends: '23:00',
    dayStartsAt: inMinutes(-600), doorsAt: inMinutes(42), startsAt: inMinutes(72), endsAt: inMinutes(300), overAt: inMinutes(700),
  },
};
const draw = (hidden = false, env = {}) => {
  const { plan } = livePlan(show, { hidden })!;
  const layout = made.layout({ ...plan, ticketsUrl: 'showbook:///show/a?tickets=1' }, env);
  return Object.fromEntries(Object.entries(layout).map(([place, node]) => [place, words(node).join(' | ')]));
};

test('before the doors every place counts down', () => {
  const drawn = draw();
  assert.match(drawn.banner!, /^SHOWBOOK \| timer \| to doors \| Golden Hour \| Greek Theatre · Berkeley \| Row 9 \| Pacific time \| Doors \| 6:30 PM .* \| Open tickets$/);
  assert.equal(drawn.compactTrailing, 'timer');
  assert.equal(drawn.expandedLeading, 'Until doors');
  assert.equal(drawn.expandedBottom, 'Golden Hour | Greek Theatre · Berkeley | Row 9 | Open tickets');
});

test('a watch or a car gets the title and the countdown', () => {
  assert.equal(draw().bannerSmall, 'Golden Hour | timer | to doors');
});

test('once its moment has passed without the app, it stops counting', () => {
  const drawn = draw(false, { isStale: true });
  assert.match(drawn.banner!, /^SHOWBOOK \| Show day \| Golden Hour/);
  assert.match(drawn.compactTrailing!, /^Show day$/);
});

test('hidden, no place names the show', () => {
  const drawn = draw(true);
  assert.doesNotMatch(JSON.stringify(drawn), /Golden|Greek|Row 9|6:30|timer/);
  assert.match(drawn.banner!, /Private \| Show (tonight|today) \| Unlock to see your plan\. \| Unlock Showbook$/);
  assert.equal(drawn.compactTrailing, 'Showbook');
  assert.match(draw(true, { isStale: true }).banner!, /Private \| Show ended/);
});

// Exercise the same iPhone adapter as the layout above. Only ActivityKit and
// secure storage are stand-ins. A new session keeps the phone's state.
function lockScreen() {
  const kept = new Map<string, string>();
  const store = {
    getItemAsync: async (key: string) => kept.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => void kept.set(key, value),
    deleteItemAsync: async (key: string) => void kept.delete(key),
  };
  const calls: string[] = [];
  const countdowns: (number | null)[] = [];
  const running = new Set<string>();
  const ended = new Set<string>();
  const instances = (items: Set<string>) => [...items].map((id) => ({
    async end(policy: string) {
      assert.equal(policy, 'immediate');
      calls.push(`end ${id}`);
      items.delete(id);
    },
    async update(props: { countTo: number | null }, stale: Date) {
      countdowns.push(props.countTo);
      calls.push(`update ${id} ${stale.getTime()}`);
    },
  }));
  const factory = {
    getInstances: () => instances(running),
    getEndedInstances: () => instances(ended),
    start(props: { countTo: number | null }, url: string, stale: Date) {
      countdowns.push(props.countTo);
      running.add(url);
      calls.push(`start ${url} ${stale.getTime()}`);
    },
  };
  const modules: Record<string, unknown> = {
    'react-native': { Platform: { OS: 'ios', isPad: false } },
    'expo-widgets': { createLiveActivity: () => factory },
  };
  const adapter = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  });
  const exports = {} as { liveActivityNative: LiveActivityNative };
  new Function('exports', 'require', adapter.outputText)(exports, (name: string) => modules[name]);
  const native = exports.liveActivityNative;
  return { calls, countdowns, running, ended, supportsEnded: 'clearEnded' in native, open: () => createLiveSession(native, store) };
}

test('a moved performance changes the countdown, a postponement or cancellation removes it', async () => {
  const { open, calls, countdowns, running } = lockScreen();
  const session = open();
  const now = Date.now();
  const sync = (one: LiveShow) => session.sync(nextLivePlan([one], { now }));
  const later = { ...show, schedule: 'rescheduled' as const, clock: { ...show.clock!, doorsAt: inMinutes(60) } };
  await sync(show);
  await sync(later);
  assert.deepEqual(countdowns, [Date.parse(show.clock!.doorsAt!), Date.parse(later.clock.doorsAt)]);
  await sync({ ...later, schedule: 'postponed' });
  assert.equal(running.size, 0);
  await sync(later);
  await sync({ ...later, schedule: 'cancelled' });
  assert.equal(running.size, 0);
  const link = 'showbook:///show/a';
  assert.deepEqual(calls, [
    `start ${link} ${Date.parse(show.clock!.doorsAt!)}`,
    `update ${link} ${Date.parse(later.clock.doorsAt)}`,
    `end ${link}`,
    `start ${link} ${Date.parse(later.clock.doorsAt)}`,
    `end ${link}`,
  ]);
});

test('relaunch after the show ends dismisses a card that was still running', async () => {
  const { open, running } = lockScreen();
  await open().sync(nextLivePlan([show]));
  assert.equal(running.size, 1);

  const relaunched = open();
  await relaunched.load();
  await relaunched.sync(nextLivePlan([show], { now: Date.parse(show.clock!.endsAt!) }));
  assert.equal(relaunched.now().state, 'none');
  assert.equal(running.size, 0);
});

test('relaunch clears cards already ended by iOS even when nothing is running', async (t) => {
  const { open, running, ended, supportsEnded } = lockScreen();
  if (!supportsEnded) return t.skip('The preview adapter only lists running cards');
  await open().sync(nextLivePlan([show]));
  assert.equal(running.size, 1);
  running.clear();
  ended.add('showbook:///show/a');
  ended.add('showbook:///show/older');

  const relaunched = open();
  await relaunched.load();
  await relaunched.sync(null);
  assert.equal(ended.size, 0);
  assert.equal(running.size, 0);
});
