/**
 * What the database holds, read on its own connection. A journey never takes
 * the app's word for a save: the app is what is being tested.
 */
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { databaseUrl } from './stack.mjs';

// Shared by the test files, so it closes itself when idle and not by one of them.
const sql = postgres(databaseUrl, { max: 2, idle_timeout: 2 });

/** Every show an account has, as stored. */
export function storedShows(persona) {
  return sql`
    SELECT s.id, s.state, s.date::text AS date, s.notes, s.seat, s.price_paid, s.ticket_count, s.updated_at,
      v.name AS venue, v.city,
      (SELECT p.name FROM show_performers sp JOIN performers p ON p.id = sp.performer_id
        WHERE sp.show_id = s.id AND sp.role = 'headliner' LIMIT 1) AS headliner
    FROM shows s JOIN venues v ON v.id = s.venue_id
    WHERE s.user_id = ${persona.id}
    ORDER BY s.created_at`;
}

/** The check every save has to pass: this show is stored, once, as typed. */
export async function assertSavedOnce(persona, expected) {
  const all = await storedShows(persona);
  const matching = all.filter((show) => show.headliner === expected.headliner);
  assert.equal(
    matching.length,
    1,
    `LOST OR DUPLICATED SAVE: expected one stored "${expected.headliner}" for ${persona.key}, found ${matching.length}`,
  );
  const [show] = matching;
  for (const [field, value] of Object.entries(expected)) {
    assert.equal(show[field], value, `stored ${field} is not what was typed`);
  }
  return show;
}

/** A notification as the product will queue it. Its id. */
export async function queuePushFor(persona, showId) {
  const [row] = await sql`
    INSERT INTO push_notifications (user_id, show_id, kind, dedupe_key, send_at, expires_at)
    VALUES (${persona.id}, ${showId}, 'show_changed', ${crypto.randomUUID()}, now() - interval '1 second', now() + interval '1 hour')
    RETURNING id`;
  return row.id;
}

export async function queuedPush(id) {
  const [row] = await sql`SELECT status, reason FROM push_notifications WHERE id = ${id}`;
  return { ...row };
}

export function registeredPhones(persona) {
  return sql`SELECT installation_id, token FROM push_devices WHERE user_id = ${persona.id}`;
}
