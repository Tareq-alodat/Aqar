import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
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

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../kernel/db/migrations");
const LISTINGS_EXPAND = "20261221000100_listings_expand.ts";

const splitMigrations = () =>
  readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.*\.ts$/.test(f) && f >= LISTINGS_EXPAND)
    .sort();
const loadMigration = async (name: string) =>
  (await import(pathToFileURL(path.join(MIGRATIONS_DIR, name)).href)) as { up(k: Knex): Promise<void>; down(k: Knex): Promise<void> };

/**
 * Steps the property/listing split back (SPEC §40.1a): OR-0a (`listings_expand`) and every later migration down,
 * newest first. For tests that re-run an older migration's down/up on tables that now carry `listing_id`; pair
 * with `stepUpListingSplit`. Calls the migration files directly (no `knex_migrations` bookkeeping), so it works
 * whatever ran before, and later OR-0b/OR-0c migrations are included without touching the tests.
 */
export async function stepDownListingSplit(db: Knex): Promise<void> {
  for (const name of splitMigrations().reverse()) await (await loadMigration(name)).down(db);
}

/** Runs OR-0a and every later migration up again, in order (after `stepDownListingSplit`). */
export async function stepUpListingSplit(db: Knex): Promise<void> {
  for (const name of splitMigrations()) await (await loadMigration(name)).up(db);
}
