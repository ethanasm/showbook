import tzLookup from '@photostructure/tz-lookup';
import { db as defaultDb, sql, venues, type Database } from '@showbook/db';
import { and, isNotNull } from 'drizzle-orm';
import { isTimeZone } from '@showbook/shared';

/** The zone at a point, from a table in the package: no outside call. */
export function timeZoneAt(latitude: number, longitude: number): string | null {
  try {
    const zone = tzLookup(latitude, longitude);
    return isTimeZone(zone) ? zone : null;
  } catch {
    // Coordinates that aren't on the globe.
    return null;
  }
}

/**
 * Gives every venue with coordinates its zone, and corrects one whose
 * coordinates have moved. Safe to run again: it writes only what changed.
 */
export async function fillVenueTimeZones(db: Database = defaultDb): Promise<number> {
  const rows = await db
    .select({ id: venues.id, lat: venues.latitude, lng: venues.longitude, timeZone: venues.timeZone })
    .from(venues)
    .where(and(isNotNull(venues.latitude), isNotNull(venues.longitude)));
  const changed = rows.flatMap((row) => {
    const zone = timeZoneAt(row.lat!, row.lng!);
    return zone && zone !== row.timeZone ? [{ id: row.id, zone }] : [];
  });
  if (changed.length === 0) return 0;
  await db.execute(sql`
    UPDATE venues SET time_zone = new.zone
    FROM jsonb_to_recordset(${JSON.stringify(changed)}::jsonb) AS new(id uuid, zone text)
    WHERE venues.id = new.id
  `);
  return changed.length;
}
