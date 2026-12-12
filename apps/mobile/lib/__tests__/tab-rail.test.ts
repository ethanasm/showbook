import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ADD_ROUTE_NAME, moveRouteFirst } from '../tab-rail';

const routes = ['index', 'shows', 'add', 'map', 'discover'].map((name) => ({ key: `${name}-k`, name }));
const state = (index: number) => ({ key: 'tabs', index, routes, routeNames: routes.map((r) => r.name) });

describe('moveRouteFirst (tablet rail order)', () => {
  it('puts Add first and keeps the others in route order', () => {
    const next = moveRouteFirst(state(0), ADD_ROUTE_NAME);
    assert.deepEqual(
      next.routes.map((r) => r.name),
      ['add', 'index', 'shows', 'map', 'discover'],
    );
  });

  it('remaps index so the focused route stays focused', () => {
    for (let i = 0; i < routes.length; i++) {
      const next = moveRouteFirst(state(i), ADD_ROUTE_NAME);
      assert.equal(next.routes[next.index], routes[i], `focused ${routes[i].name}`);
    }
  });

  it('keeps the rest of the state and does not touch the original', () => {
    const before = state(3);
    const next = moveRouteFirst(before, ADD_ROUTE_NAME);
    assert.equal(next.key, 'tabs');
    assert.deepEqual(next.routeNames, before.routeNames);
    assert.deepEqual(
      before.routes.map((r) => r.name),
      ['index', 'shows', 'add', 'map', 'discover'],
    );
  });

  it('returns the same state when the route is already first or missing', () => {
    const s = state(1);
    assert.equal(moveRouteFirst(s, 'index'), s);
    assert.equal(moveRouteFirst(s, 'nope'), s);
  });

  it('falls back to index 0 when the index points past the routes', () => {
    assert.equal(moveRouteFirst(state(9), ADD_ROUTE_NAME).index, 0);
  });
});
