/**
 * Tab order for the tablet rail. The bottom bar (phone, medium) keeps the
 * route order Home · Shows · Add · Map · Discover; the left rail on tablet
 * puts the yellow Add at the top (plan §3.2), then the other tabs in route
 * order. `app/(tabs)/_layout.tsx` hands the navigator's own tab bar a copy
 * of its state with the routes reordered, so every tab keeps its testID,
 * role, label and press behaviour.
 */

/** The name of the Add route in `app/(tabs)`. */
export const ADD_ROUTE_NAME = 'add';

interface TabState<R extends { name: string }> {
  routes: readonly R[];
  index: number;
}

/**
 * A copy of `state` with the route called `name` moved to the front and
 * `index` remapped so it still points at the focused route. Returns `state`
 * unchanged when the route is missing or already first.
 */
export function moveRouteFirst<R extends { name: string }, S extends TabState<R>>(
  state: S,
  name: string,
): S {
  const at = state.routes.findIndex((r) => r.name === name);
  if (at <= 0) return state;
  const focused = state.routes[state.index];
  const routes = [state.routes[at], ...state.routes.slice(0, at), ...state.routes.slice(at + 1)];
  const index = Math.max(0, routes.indexOf(focused));
  return { ...state, routes, index };
}
