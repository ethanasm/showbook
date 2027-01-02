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
    SELECT s.id, s.state, s.attendance, s.date::text AS date, s.notes, s.seat, s.price_paid, s.ticket_count, s.updated_at,
      s.source_refs->>'startTime' AS start_time,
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
  // Or it could wait for the morning, wherever the test runs.
  await sql`UPDATE user_preferences SET quiet_start = '00:00', quiet_end = '00:00' WHERE user_id = ${persona.id}`;
  const [change] = await sql`
    INSERT INTO show_changes (show_id, kind, source, from_status, to_date, checked_at)
    SELECT id, 'moved', 'seller', 'scheduled', date, now() FROM shows WHERE id = ${showId} RETURNING id`;
  const [row] = await sql`
    INSERT INTO push_notifications (user_id, show_id, kind, dedupe_key, send_at, expires_at)
    VALUES (${persona.id}, ${showId}, 'show_changed', ${`show_changed:${showId}:${change.id}:0`}, now() - interval '1 second', now() + interval '1 hour')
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

/**
 * What a night's read of Berkeley Playhouse's website leaves behind. `starts`
 * are 'YYYY-MM-DD HH:MM' there. The site itself can't be asked from here.
 */
export async function listProduction(title, starts) {
  const url = `https://berkeleyplayhouse.org/event/${crypto.randomUUID()}/`;
  const [{ id }] = await sql`
    INSERT INTO listed_productions (source, url, title, first_seen_at, last_seen_at)
    VALUES ('berkeley-playhouse', ${url}, ${title}, now(), now()) RETURNING id`;
  for (const start of starts) {
    const [day, time] = start.split(' ');
    await sql`
      INSERT INTO listed_performances (production_id, source_id, local_date, local_time, time_zone, starts_at,
        status, room, tickets_seen_at, first_seen_at, last_seen_at)
      VALUES (${id}, ${`start:${start}`}, ${day}, ${time}, 'America/Los_Angeles',
        (${start}::timestamp AT TIME ZONE 'America/Los_Angeles'), 'scheduled', 'Julia Morgan Theater', now(), now(), now())`;
  }
  return id;
}

/**
 * What a night's read of San Francisco Playhouse's website leaves behind: a run, its stage if that is somewhere else, and no performances.
 * @param {string} title
 * @param {{ start: string, end: string, room?: string | null, address?: string | null }} run
 */
export async function listRun(title, { start, end, room = null, address = null }) {
  await sql`
    INSERT INTO listed_productions (source, url, title, run_start, run_end, room, room_address, sale_state, first_seen_at, last_seen_at)
    VALUES ('sf-playhouse', ${`https://sfplayhouse.org/2026-2027-season/${crypto.randomUUID()}/`}, ${title}, ${start}, ${end}, ${room}, ${address}, 'on_sale', now(), now())`;
}

export async function venueIdOf(name) {
  const [row] = await sql`SELECT id FROM venues WHERE name = ${name}`;
  return row.id;
}

/** The saved shows of one production, with the performance each one points at. */
export function savedPerformances(persona, title) {
  return sql`
    SELECT s.id, s.state, s.date::text AS date, p.local_date::text AS day, to_char(p.local_time, 'HH24:MI') AS time
    FROM shows s LEFT JOIN performances p ON p.id = s.performance_id
    WHERE s.user_id = ${persona.id} AND s.production_name = ${title}
    ORDER BY s.created_at`;
}

/** Setup: the venue is one Ticketmaster knows, under this id. */
export async function knownToSeller(name, id) {
  const [row] = await sql`UPDATE venues SET ticketmaster_venue_id = ${id} WHERE name = ${name} RETURNING id`;
  return row.id;
}

/** The listing and the one performance that a read of the seller left. */
export async function listedShow(headliner) {
  const [row] = await sql`SELECT id, show_date::text AS date FROM announcements WHERE headliner = ${headliner}`;
  return row && { ...row };
}

/** What a show's schedule was and became, oldest first. */
export async function scheduleChanges(showId) {
  const rows = await sql`
    SELECT kind, from_date::text AS "from", to_date::text AS "to", source, pass_restored AS restored, seen_at IS NOT NULL AS seen
    FROM show_changes WHERE show_id = ${showId} ORDER BY created_at`;
  return rows.map((row) => ({ ...row }));
}

export async function deliveryCheck(showId) {
  const [row] = await sql`SELECT delivery_date::text AS date FROM show_schedules WHERE show_id = ${showId}`;
  return row?.date ?? null;
}

/** What someone saved about getting in to a show. */
export function storedPlans(showId) {
  return sql`
    SELECT doors_time::text AS doors, ends_time::text AS ends, entrance, entry_notes, for_date::text AS for_date
    FROM show_plans WHERE show_id = ${showId}`;
}

/**
 * A concert as a night's read of Ticketmaster leaves it: one night, and the
 * sales it announces.
 *
 * @param {{ artist: string, venue: string, day: string, time?: string,
 *   sales?: { name?: string, startsAt: Date, endsAt?: Date }[],
 *   seenDaysAgo?: number }} concert `seenDaysAgo`: when it was first read.
 */
export async function listConcert({ artist, venue, day, time = '20:00', sales = [], seenDaysAgo = 0 }) {
  const seenAt = new Date(Date.now() - seenDaysAgo * 86_400_000);
  const place = await sql`SELECT id FROM venues WHERE name = ${venue}`;
  const [{ id: venueId }] = place.length ? place : await sql`
    INSERT INTO venues (name, city, state_region, country) VALUES (${venue}, 'San Francisco', 'CA', 'US') RETURNING id`;
  const ticketUrl = `https://tickets.example/${crypto.randomUUID()}`;
  const known = await sql`SELECT id FROM performers WHERE name = ${artist}`;
  const [{ id: performerId }] = known.length ? known : await sql`INSERT INTO performers (name) VALUES (${artist}) RETURNING id`;
  const [{ id: announcementId }] = await sql`
    INSERT INTO announcements (venue_id, kind, headliner, headliner_performer_id, show_date, on_sale_status, source, ticket_url, discovered_at)
    VALUES (${venueId}, 'concert', ${artist}, ${performerId}, ${day}, 'announced', 'ticketmaster', ${ticketUrl}, ${seenAt}) RETURNING id`;
  const [{ id: performanceId }] = await sql`
    INSERT INTO performances (first_seen_at, announcement_id, venue_id, local_date, local_time, time_zone, starts_at, source, source_id, ticket_url)
    VALUES (${seenAt}, ${announcementId}, ${venueId}, ${day}, ${time}, 'America/Los_Angeles',
      (${`${day} ${time}`}::timestamp AT TIME ZONE 'America/Los_Angeles'), 'ticketmaster', ${crypto.randomUUID()}, ${ticketUrl})
    RETURNING id`;
  for (const { name = null, startsAt, endsAt = null } of sales) {
    await sql`
      INSERT INTO performance_sales (performance_id, kind, name, starts_at, ends_at, first_seen_at, last_seen_at)
      VALUES (${performanceId}, ${name ? 'presale' : 'public'}, ${name}, ${startsAt}, ${endsAt}, now(), now())`;
  }
  return { venueId, performerId, announcementId, performanceId };
}

/** As if they had followed all of it for a month. */
export async function followedForAMonth(persona) {
  await sql`UPDATE user_venue_follows SET followed_at = now() - interval '30 days' WHERE user_id = ${persona.id}`;
  await sql`UPDATE user_performer_follows SET followed_at = now() - interval '30 days' WHERE user_id = ${persona.id}`;
}

export function noticesFor(persona, title) {
  return sql`SELECT id, kind, reasons, dates::text[] AS dates FROM show_notices WHERE user_id = ${persona.id} AND title = ${title}`;
}

/** The source now gives this sale another time. */
export async function moveSale(performanceId, startsAt) {
  await sql`
    UPDATE performance_sales SET moved_from = starts_at, moved_at = now(), starts_at = ${startsAt}, revision = revision + 1
    WHERE performance_id = ${performanceId} AND kind = 'presale'`;
}

/** The listing has nothing to buy any more, and its sales are over. */
export async function closeSales(performanceId) {
  await sql`UPDATE performances SET source_status = 'offsale' WHERE id = ${performanceId}`;
  await sql`
    UPDATE performance_sales SET starts_at = now() - interval '9 days', ends_at = now() - interval '1 day'
    WHERE performance_id = ${performanceId}`;
}

/** The reminders an account has set, and what has been queued for them. */
export function saleReminders(persona) {
  return sql`
    SELECT r.show_id, r.minutes_before, x.name, x.starts_at
    FROM sale_reminders r JOIN shows s ON s.id = r.show_id JOIN performance_sales x ON x.id = r.sale_id
    WHERE s.user_id = ${persona.id} ORDER BY r.created_at`;
}

export function pushesFor(showId) {
  return sql`SELECT kind, status, reason FROM push_notifications WHERE show_id = ${showId} ORDER BY created_at`;
}

export async function alertSettings(persona) {
  const [row] = await sql`
    SELECT email_notifications AS email, follow_alerts AS follows, seen_artist_alerts AS seen, presale_programs AS programs,
      to_char(quiet_start, 'HH24:MI') AS "from", to_char(quiet_end, 'HH24:MI') AS until
    FROM user_preferences WHERE user_id = ${persona.id}`;
  return { ...row };
}

/** A night Ticketmaster lists, as the ingest stores it. `start` is 'YYYY-MM-DD HH:MM' in San Francisco. */
export async function listPerformance(title, venue, start) {
  const [day, time] = start.split(' ');
  const source = crypto.randomUUID();
  const [place] = await sql`
    INSERT INTO venues (name, city, state_region, country) VALUES (${venue}, 'San Francisco', 'CA', 'US') RETURNING id`;
  const [run] = await sql`
    INSERT INTO announcements (venue_id, kind, headliner, production_name, show_date, on_sale_status, source, source_event_id)
    VALUES (${place.id}, 'theatre', ${title}, ${title}, ${day}, 'on_sale', 'ticketmaster', ${source}) RETURNING id`;
  const [row] = await sql`
    INSERT INTO performances (announcement_id, venue_id, local_date, local_time, time_zone, starts_at, source, source_id)
    VALUES (${run.id}, ${place.id}, ${day}, ${time}, 'America/Los_Angeles',
      (${start}::timestamp AT TIME ZONE 'America/Los_Angeles'), 'ticketmaster', ${source}) RETURNING id`;
  return row.id;
}

/** A run watched from Discover has no date until the person picks a night. Made from a saved show here. */
export async function forgetDate(persona, showId) {
  await sql`UPDATE shows SET date = NULL WHERE id = ${showId} AND user_id = ${persona.id}`;
}

/** A venue's website last answered this long ago. It can't be asked from here. */
export async function siteAnswered(source, venueId, hoursAgo = 0, { url = 'https://berkeleyplayhouse.org/shows/', level = 'performances' } = {}) {
  const at = new Date(Date.now() - hoursAgo * 3_600_000);
  await sql`
    INSERT INTO listing_reads (source, last_read_at, venue_id, official_url, level)
    VALUES (${source}, ${at}, ${venueId}, ${url}, ${level})
    ON CONFLICT (source) DO UPDATE SET last_read_at = ${at}, venue_id = ${venueId}, official_url = excluded.official_url, level = excluded.level`;
}

export async function suggestionsBy(persona) {
  const rows = await sql`SELECT venue_name, url FROM venue_listing_suggestions WHERE user_id = ${persona.id} ORDER BY created_at`;
  return rows.map((row) => ({ ...row }));
}

/** The names of what an account follows and gets news about. */
export async function activeFollows(persona) {
  const rows = await sql`
    SELECT v.name FROM user_venue_follows f JOIN venues v ON v.id = f.venue_id WHERE f.user_id = ${persona.id} AND f.active
    UNION ALL SELECT p.name FROM user_performer_follows f JOIN performers p ON p.id = f.performer_id WHERE f.user_id = ${persona.id} AND f.active
    ORDER BY 1`;
  return rows.map((row) => row.name);
}

/** The photos kept with a show. */
export function storedPhotos(showId) {
  return sql`SELECT status, bytes::int AS bytes FROM media_assets WHERE show_id = ${showId} ORDER BY created_at`;
}

/** What an operator does on the venue's page: a source that says its shows are outdoors. */
export function markOutdoors(showId) {
  return sql`UPDATE venues SET outdoor_source = 'https://greek.test/about' WHERE id = (SELECT venue_id FROM shows WHERE id = ${showId})`;
}

/** How often a show's setlist was looked for. Null when it isn't waiting to be looked for again. */
export async function setlistLooks(showId) {
  const [row] = await sql`SELECT attempts FROM enrichment_queue WHERE show_id = ${showId} AND type = 'setlist'`;
  return row?.attempts ?? null;
}
