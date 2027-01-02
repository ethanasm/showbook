/**
 * The test accounts, with fixed ids so a session made for one keeps working
 * after a reset. `.test` is a reserved ending no real person can have, and a
 * production server refuses it (lib/test-identity.ts).
 */
import { encode } from 'next-auth/jwt';

/** Only ever used by the journey stack, which listens on this machine alone. */
export const JOURNEY_SECRET = 'showbook-journey-secret';

const persona = (key, name) => ({ key, id: `journey-${key}`, email: `${key.replace('_', '-')}@journey.test`, name });

export const PERSONAS = {
  free_user: persona('free_user', 'Free User'),
  pass_user: persona('pass_user', 'Pass User'),
  pro_user: persona('pro_user', 'Pro User'),
  other_user: persona('other_user', 'Other User'),
  legacy_user: persona('legacy_user', 'Legacy Subscriber'),
  lifetime_user: persona('lifetime_user', 'Lifetime User'),
  expired_user: persona('expired_user', 'Expired User'),
  refunded_user: persona('refunded_user', 'Refunded User'),
  moved_user: persona('moved_user', 'Moved User'),
  cancelled_user: persona('cancelled_user', 'Cancelled User'),
  race_user: persona('race_user', 'Race User'),
  discovery_user: persona('discovery_user', 'Discovery User'),
  unbought_user: persona('unbought_user', 'Unbought User'),
  bought_user: persona('bought_user', 'Bought User'),
  home_user: persona('home_user', 'Home User'),
};

export const SESSION_COOKIE = 'authjs.session-token';

/** The same JWT the website's cookie and the phone app's bearer carry. */
export function mintSession(persona, { secret = JOURNEY_SECRET, days = 30 } = {}) {
  return encode({
    token: { sub: persona.id, id: persona.id, name: persona.name, email: persona.email },
    secret,
    salt: SESSION_COOKIE,
    maxAge: days * 86_400,
  });
}
