import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkRobots } from '../runtime';

describe('checkRobots', () => {
  const cases: Array<[name: string, txt: string, path: string, allowed: boolean]> = [
    ['no rules', '', '/calendar', true],
    ['an empty Disallow', 'User-agent: *\nDisallow:', '/calendar', true],
    ['everything disallowed', 'User-agent: *\nDisallow: /', '/calendar', false],
    ['the longest rule wins, in any order', 'User-agent: *\nAllow: /calendar\nDisallow: /', '/calendar/', true],
    ['Allow wins a tie', 'User-agent: *\nDisallow: /cal\nAllow: /cal', '/cal', true],
    ['agents sharing a group', 'User-agent: *\nUser-agent: OtherBot\nDisallow: /cal', '/cal', false],
    ['a group for another bot', 'User-agent: OtherBot\nDisallow: /', '/cal', true],
    ['our own group replaces *', 'User-agent: *\nDisallow: /\n\nUser-agent: ShowbookBot\nDisallow: /admin', '/cal', true],
    ['a wildcard', 'User-agent: *\nDisallow: /*?month=', '/cal?month=2', false],
    ['a wildcard that does not match', 'User-agent: *\nDisallow: /*?month=', '/cal', true],
    ['an end anchor', 'User-agent: *\nDisallow: /*.pdf$', '/cal.pdf', false],
    ['an end anchor further on', 'User-agent: *\nDisallow: /cal$', '/calendar', true],
    ['comments', 'User-agent: * # all\nDisallow: /cal # no', '/cal', false],
  ];
  for (const [name, txt, path, allowed] of cases) {
    it(name, () => assert.equal(checkRobots(txt, path), allowed));
  }
});
