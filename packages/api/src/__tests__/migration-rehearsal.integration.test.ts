/**
 * Applies the newest migrations to a database that already has people in it:
 * everything up to BASE, then a history worth losing, then the rest. Nobody's
 * row may change, and the previous release, which is still serving while a
 * deploy migrates, has to go on reading and writing.
 *
 * BASE is the last migration production has. Move it forward with the seed
 * when a later migration touches the same tables.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type postgresType from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '@showbook/db';
import { fillVenueTimeZones } from '../venue-time-zone';

// The driver is a dependency of packages/db.
const driver = createRequire(path.resolve(__dirname, '../../../db/package.json'))('postgres');
const postgres: typeof postgresType = driver.default ?? driver;

const BASE = '0083_photo_credits_store_links.sql';
const DIR = path.resolve(__dirname, '../../../db/drizzle');
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
const NAME = `showbook_rehearsal_${process.pid}`;

const server = process.env.DATABASE_URL!;
const url = (name: string) => Object.assign(new URL(server), { pathname: `/${name}` }).toString();

async function migrate(sql: postgresType.Sql, which: string[]) {
  for (const file of which) {
    await sql.begin(async (tx) => {
      for (const statement of readFileSync(path.join(DIR, file), 'utf8').split('--> statement-breakpoint')) {
        if (statement.trim()) await tx.unsafe(statement);
      }
    });
  }
}

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function seed(sql: postgresType.Sql) {
  await sql`INSERT INTO users (id, email, name) VALUES ('ann', 'ann@journey.test', 'Ann'), ('bo', 'bo@journey.test', 'Bo')`;
  await sql`INSERT INTO venues (id, name, city, country, latitude, longitude) VALUES
    (${id(1)}, 'Playhouse', 'San Francisco', 'US', 37.787, -122.41), (${id(2)}, 'Somewhere', 'Unknown', 'US', NULL, NULL)`;
  await sql`INSERT INTO announcements (id, venue_id, kind, headliner, show_date, performance_dates, on_sale_status, source)
    VALUES (${id(10)}, ${id(1)}, 'theatre', 'A Play', '2027-03-06', '{2027-03-06,2027-03-07}', 'on_sale', 'scraped')`;
  const show = (n: number, user: string, kind: string, state: string, date: string | null, more: object = {}) => ({
    id: id(n), user_id: user, venue_id: id(1), kind, state, date, end_date: null, notes: null, seat: null, price_paid: null, ...more,
  });
  await sql`INSERT INTO shows ${sql([
    show(20, 'ann', 'theatre', 'watching', null), // no night picked yet
    show(21, 'ann', 'festival', 'ticketed', '2027-08-06', { end_date: '2027-08-08' }),
    show(22, 'ann', 'theatre', 'ticketed', '2027-03-06', { seat: 'C 12', notes: 'matinee', price_paid: '40.00' }),
    show(23, 'ann', 'theatre', 'ticketed', '2027-03-06', { seat: 'F 2', notes: 'evening' }),
    show(24, 'bo', 'concert', 'past', '1999-07-04', { notes: 'my private note', venue_id: id(2) }),
  ])}`;
  await sql`INSERT INTO show_announcement_links (show_id, announcement_id) VALUES (${id(20)}, ${id(10)})`;
  await sql`INSERT INTO media_assets (user_id, show_id, media_type, status, storage_key, mime_type, bytes)
    VALUES ('bo', ${id(24)}, 'photo', 'ready', 'showbook/bo/24/a.jpg', 'image/jpeg', 1234)`;
  await sql`INSERT INTO user_subscriptions (user_id, store, sandbox, product_id, period_started_at, expires_at)
    VALUES ('bo', 'stripe', false, 'showbook_yearly', '2026-12-30', '2027-12-30')`;
}

describe('the newest migrations, on a database with people in it', () => {
  const admin = postgres(server, { max: 1, onnotice: () => {} });
  let sql: postgresType.Sql;
  before(async () => {
    await admin.unsafe(`CREATE DATABASE ${NAME}`);
    sql = postgres(url(NAME), { max: 1, onnotice: () => {} });
    await migrate(sql, files.slice(0, files.indexOf(BASE) + 1));
  });
  after(async () => {
    await sql?.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`);
    await admin.end();
  });

  it('changes no existing row, and the previous release keeps working', async () => {
    await seed(sql);
    const columns = await sql<{ t: string; cols: string }[]>`
      SELECT table_name AS t, string_agg(format('%I', column_name), ', ' ORDER BY ordinal_position) AS cols
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public')
      GROUP BY 1 ORDER BY 1`;
    // The columns the previous release knows, whatever is added next to them.
    const everything = async () => {
      const out: Record<string, string[]> = {};
      for (const { t, cols } of columns) {
        out[t] = (await sql.unsafe(`SELECT to_jsonb(x)::text AS row FROM (SELECT ${cols} FROM "${t}") x`))
          .map((r) => r.row as string)
          .sort();
      }
      return out;
    };
    const original = await everything();
    assert.equal(original.shows.length, 5);

    await migrate(sql, files.slice(files.indexOf(BASE) + 1));
    assert.deepEqual(await everything(), original);

    // The backfill, twice: the zone is set once, and only where there are
    // coordinates to read it from.
    const db = drizzle(sql, { schema }) as unknown as schema.Database;
    assert.equal(await fillVenueTimeZones(db), 1);
    assert.equal(await fillVenueTimeZones(db), 0);
    assert.deepEqual(
      (await sql`SELECT time_zone FROM venues ORDER BY id`).map((r) => r.time_zone),
      ['America/Los_Angeles', null],
    );
    assert.deepEqual(await everything(), original);

    // The previous release saving, editing and deleting.
    await sql`INSERT INTO shows (id, user_id, venue_id, kind, state, date) VALUES (${id(25)}, 'ann', ${id(1)}, 'comedy', 'past', '2026-01-02')`;
    await sql`UPDATE shows SET seat = 'C 13' WHERE id = ${id(22)}`;
    await sql`DELETE FROM shows WHERE id = ${id(25)}`;
    assert.equal((await sql`SELECT count(*)::int AS n FROM shows`)[0].n, 5);
  });
});
