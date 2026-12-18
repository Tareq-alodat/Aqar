import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Knex } from "knex";
import { checkListingContract, contractProblems, insertListing, listingRef, updateListing, type ListingRef } from "../../modules/listings";

/**
 * The listing/property split for the DB tests (SPEC §40.1a, OR-0c PR 4): the contract check after every file, the
 * helpers for tests that create or change listings with their own SQL, and the migration steps for tests that run
 * an older migration's down/up.
 */

/** One line per problem of the listings contract check (empty when the split holds). */
export async function listingContractProblems(db: Knex | Knex.Transaction): Promise<string[]> {
  return contractProblems(await checkListingContract(db, { limit: Number.MAX_SAFE_INTEGER }));
}

/** The listing-level tables that carry `listing_id` (§40.1a). */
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

/**
 * For tests that create a listing with their own SQL: a new property and its listing from one row in the old
 * one-table shape (the listings module's write, so each column goes to its table). Returns both ids.
 */
export const insertTestListing = (db: Knex | Knex.Transaction, row: Record<string, unknown>): Promise<ListingRef> => insertListing(db, row);

/** For tests that change a listing with their own SQL: each column to its table (offer → listings, asset → its property). */
export async function updateTestListing(db: Knex | Knex.Transaction, listingId: number, update: Record<string, unknown>): Promise<void> {
  await updateListing(db, await listingRef(db, listingId), update);
}

/** Several listings at once (`whereIn` style). */
export async function updateTestListings(db: Knex | Knex.Transaction, listingIds: readonly number[], update: Record<string, unknown>): Promise<void> {
  for (const id of listingIds) await updateTestListing(db, id, update);
}

/** The asset's columns of `properties` (every column that is not a frozen offer column, `id` or a row time). */
export const ASSET_COLUMNS = [
  "country_code",
  "admin_area_id",
  "property_type",
  "area_sqm",
  "bedrooms",
  "bathrooms",
  "floors",
  "floor_number",
  "age_years",
  "parking",
  "garden",
  "pool",
  "elevator",
  "furnished",
  "amenities",
  "point",
  "display_point",
  "location_precision",
  "address",
  "land_zoning",
  "apartment_style",
  "land_area_sqm",
  "location_group_id",
  "area_basis",
  "land_area_basis",
  "construction_status",
  "expected_delivery_date",
  "tenure",
  "lease_years_remaining",
  "service_charge",
  "service_charge_period",
] as const;

/** SQL of the old one-table shape: every listing with its property's asset columns; `id` is the listing id. */
export const LISTING_ROWS_SQL = `SELECT l.*, ${ASSET_COLUMNS.map((c) => `p.${c}`).join(", ")} FROM listings l JOIN properties p ON p.id = l.property_id`;

/**
 * For test reads that think in the old one-table shape: each listing with its property's asset columns, `id` the
 * listing id, under the alias `properties` (or the one given), so a test's unqualified columns and `properties.x`
 * keep working. Read-only: writes go through {@link insertTestListing} / {@link updateTestListing}.
 */
export const listingsTable = (db: Knex | Knex.Transaction, alias = "properties") => db.from(db.raw(`(${LISTING_ROWS_SQL}) AS ??`, [alias]));

/**
 * For tests that delete listings with their own SQL: the listings the scope picks, then each of their properties
 * that no other listing still offers (what deleting a draft does, SPEC §40.1a).
 */
export async function deleteTestListings(db: Knex | Knex.Transaction, scope: (q: Knex.QueryBuilder) => void): Promise<void> {
  const q = db("listings");
  scope(q);
  const rows = (await q.select("id", "property_id")) as Array<{ id: number; property_id: number }>;
  if (!rows.length) return;
  await db("listings")
    .whereIn(
      "id",
      rows.map((r) => r.id),
    )
    .delete();
  await db("properties")
    .whereIn(
      "id",
      rows.map((r) => r.property_id),
    )
    .whereNotExists(db("listings").whereRaw("listings.property_id = properties.id"))
    .delete();
}

/** A listing's property id. */
export async function propertyOfListing(db: Knex | Knex.Transaction, listingId: number): Promise<number> {
  return (await listingRef(db, listingId)).property_id;
}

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

/** Runs every migration newer than `name` down, newest first (for a test that re-runs `name`'s own down/up). */
export async function stepDownAfter(db: Knex, name: string): Promise<void> {
  for (const f of splitMigrations().filter((m) => m > name).reverse()) await (await loadMigration(f)).down(db);
}

/** Runs every migration newer than `name` up again, in order (after `stepDownAfter`). */
export async function stepUpAfter(db: Knex, name: string): Promise<void> {
  for (const f of splitMigrations().filter((m) => m > name)) await (await loadMigration(f)).up(db);
}
