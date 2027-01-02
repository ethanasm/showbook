import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { livePlan, type LiveShow } from '@showbook/shared';
import ts from 'typescript';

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
