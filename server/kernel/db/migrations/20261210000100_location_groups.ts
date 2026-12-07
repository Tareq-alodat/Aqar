import { randomInt } from "node:crypto";
import type { Knex } from "knex";

/**
 * Buildings and a smaller public offset (SPEC §4.3):
 * - `location_groups`: one row per building. Units in the same building share one public point, which also closes
 *   a leak (averaging per-unit random offsets approached the true point). `anchor_point` (the first unit's true
 *   point) is internal; `display_point` is computed once and never recomputed; groups are never deleted.
 * - `properties.location_group_id` (owned by the listings module with the table).
 * - The public offset becomes 50–100 m (was 150–300 m).
 *
 * Existing rows: there is no production data, so every public point is recomputed once here: unit listings with a
 * point are grouped (same parcel key ignoring the unit number, else an anchor within 15 m in the same country), in
 * `published_at` order, each group gets a fresh 50–100 m point copied to its units, and every other listing gets a
 * fresh 50–100 m point. `updated_at` is left untouched.
 *
 * Frozen here (migrations never import app code): the unit types and the parcel scheme as of this migration.
 * The live rules are `server/modules/listings/services/buildingService.ts` (with `LOCATION_PRIVACY`).
 */

const UNIT_TYPES = ["apartment", "hotel_apartment", "shop", "office", "clinic", "showroom"];
const PARCEL_SCHEMES: Record<string, string> = { JO: "jo_land_parcel" };
const SAME_BUILDING_M = 15;
const POINT = "ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography";

const random = () => randomInt(0, 2 ** 48 - 1) / (2 ** 48 - 1);
const offset = (min: number, max: number) => ({ d: min + random() * (max - min), b: random() * 2 * Math.PI });

async function withoutUpdatedAt(knex: Knex, fn: () => Promise<void>) {
  await knex.raw("ALTER TABLE properties DISABLE TRIGGER properties_updated_at");
  try {
    await fn();
  } finally {
    await knex.raw("ALTER TABLE properties ENABLE TRIGGER properties_updated_at");
  }
}

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable("location_groups", (t) => {
    t.uuid("id").primary().defaultTo(knex.raw("gen_random_uuid()"));
    t.specificType("country_code", "char(2)").notNullable().references("code").inTable("countries").onDelete("RESTRICT");
    t.specificType("anchor_point", "geography(Point,4326)").notNullable();
    t.specificType("display_point", "geography(Point,4326)").notNullable();
    t.timestamp("created_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw("CREATE INDEX location_groups_anchor_gist ON location_groups USING gist (anchor_point)");
  await knex.raw("CREATE INDEX location_groups_display_geom_gist ON location_groups USING gist ((display_point::geometry))");
  await knex.schema.alterTable("properties", (t) => {
    t.uuid("location_group_id").nullable().references("id").inTable("location_groups").onDelete("RESTRICT");
    t.index(["location_group_id"]);
  });

  await withoutUpdatedAt(knex, async () => {
    const units = (
      await knex.raw<{ rows: Array<{ id: number; country_code: string; px: number; py: number }> }>(
        `SELECT id, country_code, ST_X(point::geometry) AS px, ST_Y(point::geometry) AS py
           FROM properties WHERE point IS NOT NULL AND property_type = ANY(?)
          ORDER BY published_at NULLS LAST, id`,
        [UNIT_TYPES],
      )
    ).rows;
    for (const u of units) {
      const scheme = PARCEL_SCHEMES[u.country_code];
      let gid: string | undefined;
      if (scheme) {
        gid = (
          await knex.raw<{ rows: Array<{ gid: string }> }>(
            `SELECT q.location_group_id AS gid
               FROM property_identifiers mi
               JOIN property_identifiers oi
                 ON oi.scheme = mi.scheme AND oi.country_code = mi.country_code AND oi.property_id <> mi.property_id
                AND NOT oi.needs_dls_numbers AND split_part(oi.value_normalized, '/', 1) = split_part(mi.value_normalized, '/', 1)
               JOIN properties q ON q.id = oi.property_id AND q.location_group_id IS NOT NULL
               JOIN location_groups g ON g.id = q.location_group_id AND g.country_code = ?
              WHERE mi.property_id = ? AND mi.scheme = ? AND NOT mi.needs_dls_numbers
              ORDER BY ST_Distance(g.anchor_point, ${POINT}) LIMIT 1`,
            [u.country_code, u.id, scheme, u.px, u.py],
          )
        ).rows[0]?.gid;
      }
      gid ??= (
        await knex.raw<{ rows: Array<{ id: string }> }>(
          `SELECT id FROM location_groups WHERE country_code = ? AND ST_DWithin(anchor_point, ${POINT}, ?)
            ORDER BY ST_Distance(anchor_point, ${POINT}), created_at, id LIMIT 1`,
          [u.country_code, u.px, u.py, SAME_BUILDING_M, u.px, u.py],
        )
      ).rows[0]?.id;
      if (!gid) {
        const o = offset(50, 100);
        gid = (
          await knex.raw<{ rows: Array<{ id: string }> }>(
            `INSERT INTO location_groups (country_code, anchor_point, display_point) VALUES (?, ${POINT}, ST_Project(${POINT}, ?::float8, ?::float8)) RETURNING id`,
            [u.country_code, u.px, u.py, u.px, u.py, o.d, o.b],
          )
        ).rows[0]!.id;
      }
      await knex.raw(
        "UPDATE properties p SET location_group_id = g.id, display_point = g.display_point FROM location_groups g WHERE g.id = ? AND p.id = ?",
        [gid, u.id],
      );
    }

    const others = (
      await knex.raw<{ rows: Array<{ id: number }> }>("SELECT id FROM properties WHERE point IS NOT NULL AND NOT (property_type = ANY(?)) ORDER BY id", [UNIT_TYPES])
    ).rows;
    for (const o of others) {
      const off = offset(50, 100);
      await knex.raw("UPDATE properties SET display_point = ST_Project(point, ?::float8, ?::float8) WHERE id = ?", [off.d, off.b, o.id]);
    }
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable("properties", (t) => {
    t.dropColumn("location_group_id");
  });
  await knex.schema.dropTable("location_groups");
  // Back to one 150–300 m point per listing.
  await withoutUpdatedAt(knex, async () => {
    const rows = (await knex.raw<{ rows: Array<{ id: number }> }>("SELECT id FROM properties WHERE point IS NOT NULL ORDER BY id")).rows;
    for (const r of rows) {
      const o = offset(150, 300);
      await knex.raw("UPDATE properties SET display_point = ST_Project(point, ?::float8, ?::float8) WHERE id = ?", [o.d, o.b, r.id]);
    }
  });
}
