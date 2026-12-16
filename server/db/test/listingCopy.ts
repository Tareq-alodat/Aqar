import type { Knex } from "knex";
import { checkListingParity, parityProblems } from "../../modules/listings";

/**
 * The OR-0a agreement check for the DB tests (SPEC §40.1a, "a DB test checks after each write that the copies
 * agree"), on the listings module's parity check (`checkListingParity`, also `npm run listings:parity`).
 * Returns one line per disagreement between `properties` and `listings` (empty when the copies agree).
 */
export async function listingCopyDisagreements(db: Knex | Knex.Transaction): Promise<string[]> {
  const report = await checkListingParity(db, { limit: Number.MAX_SAFE_INTEGER });
  return parityProblems({ ...report, listingIds: [] });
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

/** Rows of the tables with both columns whose `listing_id` is not their `property_id`. */
export async function listingIdDisagreements(db: Knex | Knex.Transaction): Promise<string[]> {
  const report = await checkListingParity(db, { limit: 0 });
  return report.listingIds.map((t) => `${t.table}: ${t.rows} rows with listing_id ≠ property_id`);
}

/**
 * For tests that write `properties` with their own SQL: the listings module's copy (OR-0a double write), so
 * the check at the end of the file sees agreeing rows. Re-exported here so a test of any module can use it.
 */
export { syncListings } from "../../modules/listings";
