import type { Knex } from "knex";
import { randomInt } from "node:crypto";
import { syncListing } from "./listingCopy";
import { isUnitType } from "./submissionService";

/**
 * Location privacy settings (SPEC §4.3), one place: the public offset of every listing and every building, and
 * what counts as the same building. The parcel schemes are the identifier schemes whose normalized value is
 * "<parcel key>/<unit number>" (§2.4): units with the same parcel key are one building.
 */
export const LOCATION_PRIVACY = {
  /** The public point is the true point moved this many metres (min–max) in a random direction, once. */
  offset: { minM: 50, maxM: 100 },
  /** Without a common parcel, a unit joins the nearest building whose first unit is within this distance. */
  sameBuildingMaxM: 15,
  /** Parcel identifier scheme per country (country code → scheme key). */
  parcelSchemes: { JO: "jo_land_parcel" } as Readonly<Record<string, string>>,
} as const;

/** Cryptographically random number in [0, 1). */
export const secureRandom = (): number => randomInt(0, 2 ** 48 - 1) / (2 ** 48 - 1);

/** A random public offset within LOCATION_PRIVACY (metres, radians), applied with ST_Project. */
export function randomOffset(random: () => number = secureRandom): { distanceM: number; bearing: number } {
  const { minM, maxM } = LOCATION_PRIVACY.offset;
  return { bearing: random() * 2 * Math.PI, distanceM: minM + random() * (maxM - minM) };
}

/** SQL for a public point offset from `point` (a geography column or expression), with its two bindings. */
export function offsetPointSql(point: string, random: () => number = secureRandom): { sql: string; bindings: [number, number] } {
  const { distanceM, bearing } = randomOffset(random);
  return { sql: `ST_Project(${point}, ?::float8, ?::float8)`, bindings: [distanceM, bearing] };
}

/**
 * Buildings (SPEC §4.3): units in the same building — the unit property types (`PROPERTY_TYPE_CONFIG[type].unit`:
 * apartments, hotel apartments, shops, offices, clinics, showrooms) — share one `location_groups` row and so one
 * public point. One display point per building also closes a leak: with a random offset per unit, averaging the
 * units' public points would approach the true point (the reason offsets are never computed per request).
 *
 * - **Same building:** the same parcel key in the country's parcel scheme (§2.4, ignoring the unit number),
 *   else the nearest group in the same country whose anchor (its first unit's true point) is within
 *   `LOCATION_PRIVACY.sameBuildingMaxM`.
 * - A group's `display_point` is computed once (50–100 m, random direction, server-side crypto randomness) and
 *   never recomputed; groups are never deleted. `properties.display_point` always equals its group's.
 * - Runs in the caller's transaction, one query at a time (no Promise.all on a transaction).
 * - `anchor_point` is internal: never selected by public code.
 */

interface ListingLocation {
  id: number;
  country_code: string;
  property_type: string;
  location_group_id: string | null;
  px: number | null;
  py: number | null;
}

const POINT = "ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography";

/** Groups the unit could belong to, best first: same parcel (nearest anchor first), then anchors within reach. */
async function candidateGroups(trx: Knex, l: ListingLocation): Promise<string[]> {
  const out: string[] = [];
  const scheme = LOCATION_PRIVACY.parcelSchemes[l.country_code];
  if (scheme) {
    const parcel = await trx.raw<{ rows: Array<{ gid: string }> }>(
      `SELECT q.location_group_id AS gid
         FROM property_identifiers mi
         JOIN property_identifiers oi
           ON oi.scheme = mi.scheme AND oi.country_code = mi.country_code AND oi.property_id <> mi.property_id
          AND NOT oi.needs_dls_numbers
          AND split_part(oi.value_normalized, '/', 1) = split_part(mi.value_normalized, '/', 1)
         JOIN properties q ON q.id = oi.property_id AND q.location_group_id IS NOT NULL
         JOIN location_groups g ON g.id = q.location_group_id AND g.country_code = ?
        WHERE mi.property_id = ? AND mi.scheme = ? AND NOT mi.needs_dls_numbers
        GROUP BY q.location_group_id, g.anchor_point
        ORDER BY min(ST_Distance(g.anchor_point, ${POINT}))`,
      [l.country_code, l.id, scheme, l.px, l.py],
    );
    for (const r of parcel.rows) out.push(r.gid);
  }
  const near = await trx.raw<{ rows: Array<{ id: string }> }>(
    `SELECT id FROM location_groups
      WHERE country_code = ? AND ST_DWithin(anchor_point, ${POINT}, ?)
      ORDER BY ST_Distance(anchor_point, ${POINT}), created_at, id`,
    [l.country_code, l.px, l.py, LOCATION_PRIVACY.sameBuildingMaxM, l.px, l.py],
  );
  for (const r of near.rows) if (!out.includes(r.id)) out.push(r.id);
  return out;
}

async function joinGroup(trx: Knex, propertyId: number, groupId: string): Promise<void> {
  await trx.raw(
    `UPDATE properties p SET location_group_id = g.id, display_point = g.display_point
       FROM location_groups g WHERE g.id = ? AND p.id = ?`,
    [groupId, propertyId],
  );
}

/** A new building for this unit: anchored at its true point, with its own public point computed once. */
// The offset is drawn in Node (crypto randomness) and applied with ST_Project, not SQL random().
async function createGroup(trx: Knex, l: ListingLocation, random: () => number): Promise<string> {
  const { distanceM, bearing } = randomOffset(random);
  const r = await trx.raw<{ rows: Array<{ id: string }> }>(
    `INSERT INTO location_groups (country_code, anchor_point, display_point)
     VALUES (?, ${POINT}, ST_Project(${POINT}, ?::float8, ?::float8)) RETURNING id`,
    [l.country_code, l.px, l.py, l.px, l.py, distanceM, bearing],
  );
  return r.rows[0]!.id;
}

/**
 * Puts a listing in the right building after its true point, type or parcel identifier was saved (wizard steps,
 * staff edits, resubmission): units join (or found) a building and take its public point; a unit that left its
 * building joins another one; a listing that is no longer a unit leaves its building with its own fresh public
 * point. Listings without a point are left as they are. `random` is for the seeds (a deterministic generator);
 * everything else uses the default crypto randomness.
 */
export async function syncLocationGroup(trx: Knex, propertyId: number, random: () => number = secureRandom): Promise<void> {
  await placeInBuilding(trx, propertyId, random);
  // The asset's columns are not copied, but the row's updated_at is (OR-0a double write, §40.1a).
  await syncListing(trx, propertyId);
}

async function placeInBuilding(trx: Knex, propertyId: number, random: () => number): Promise<void> {
  const l = (await trx("properties")
    .where({ id: propertyId })
    .first("id", "country_code", "property_type", "location_group_id", trx.raw("ST_X(point::geometry) AS px"), trx.raw("ST_Y(point::geometry) AS py"))) as
    | ListingLocation
    | undefined;
  if (!l) return;
  if (l.px === null || l.py === null) {
    if (l.location_group_id) await trx("properties").where({ id: propertyId }).update({ location_group_id: null });
    return;
  }
  if (!isUnitType(l.property_type)) {
    if (l.location_group_id) {
      // No longer a unit (retyped): leaves the building, with its own public point.
      const own = offsetPointSql("point", random);
      await trx("properties").where({ id: propertyId }).update({ location_group_id: null, display_point: trx.raw(own.sql, own.bindings) });
    }
    return;
  }
  const candidates = await candidateGroups(trx, l);
  const target = l.location_group_id && candidates.includes(l.location_group_id) ? l.location_group_id : (candidates[0] ?? (await createGroup(trx, l, random)));
  await joinGroup(trx, propertyId, target);
}
