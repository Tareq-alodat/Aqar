import type { Knex } from "knex";

/**
 * The OR-0a agreement check (SPEC §40.1a, "a DB test checks after each write that the copies agree"): every
 * property has its listing (same id, `property_id` = that id), every listing has its property, and every column
 * the two tables share has the same value; `listing_purpose` is the one derived from the listing type and rent
 * period. The shared columns are read from the catalog, so a column added to one table and not copied by
 * `syncListings` is caught too. Returns one line per disagreement (empty when the copies agree).
 */
export async function listingCopyDisagreements(db: Knex | Knex.Transaction): Promise<string[]> {
  const shared = (
    await db.raw<{ rows: Array<{ column_name: string }> }>(
      `SELECT l.column_name FROM information_schema.columns l
         JOIN information_schema.columns p
           ON p.table_schema = l.table_schema AND p.table_name = 'properties' AND p.column_name = l.column_name
        WHERE l.table_schema = current_schema() AND l.table_name = 'listings' AND l.column_name <> 'id'
        ORDER BY l.column_name`,
    )
  ).rows.map((r) => r.column_name);
  const differs = shared.map((c) => `CASE WHEN l.${c} IS DISTINCT FROM p.${c} THEN '${c}' END`).join(", ");
  const rows = (
    await db.raw<{ rows: Array<{ pid: number | null; lid: number | null; columns: string[] }> }>(
      `SELECT p.id AS pid, l.id AS lid,
              array_remove(ARRAY[
                ${differs},
                CASE WHEN l.property_id IS DISTINCT FROM p.id THEN 'property_id' END,
                CASE WHEN l.listing_purpose IS DISTINCT FROM (CASE p.listing_type
                    WHEN 'sale' THEN 'sale' WHEN 'exchange' THEN 'exchange'
                    WHEN 'rent' THEN CASE WHEN p.rent_period IN ('daily', 'weekly') THEN 'short_term_rent' ELSE 'annual_lease' END
                  END) THEN 'listing_purpose' END
              ]::text[], NULL) AS columns
         FROM properties p
         FULL JOIN listings l ON l.id = p.id
        ORDER BY COALESCE(p.id, l.id)`,
    )
  ).rows;
  const out: string[] = [];
  for (const r of rows) {
    if (r.lid === null) out.push(`property ${r.pid} has no listing`);
    else if (r.pid === null) out.push(`listing ${r.lid} has no property`);
    else if (r.columns.length) out.push(`listing ${r.lid} differs in ${r.columns.join(", ")}`);
  }
  return out;
}

/** The listing-level tables whose `listing_id` must equal `property_id` until OR-0b (§40.1a). */
export const LISTING_LEVEL_TABLES = [
  "property_images",
  "price_history",
  "property_views",
  "saved_properties",
  "listing_indicator_snapshots",
  "listing_price_proposals",
  "listing_reports",
  "listing_payment_plans",
  "listing_finishes",
  "listing_assistant_runs",
  "listing_risk_flags",
] as const;

/** Rows of the listing-level tables whose `listing_id` is not their `property_id`. */
export async function listingIdDisagreements(db: Knex | Knex.Transaction): Promise<string[]> {
  const out: string[] = [];
  for (const table of LISTING_LEVEL_TABLES) {
    const r = await db(table).whereRaw("listing_id IS DISTINCT FROM property_id").count({ n: "*" }).first();
    const n = Number(r?.n ?? 0);
    if (n) out.push(`${table}: ${n} rows with listing_id ≠ property_id`);
  }
  return out;
}

/**
 * For tests that write `properties` with their own SQL: the listings module's copy (OR-0a double write), so
 * the check at the end of the file sees agreeing rows. Re-exported here so a test of any module can use it.
 */
export { syncListings } from "../../modules/listings";
