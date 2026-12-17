import type { Knex } from "knex";
import { withOfferRules } from "./offerRules";

/**
 * Where a listing's columns live (SPEC §40.1a, OR-0c PR 4, "contract"): the offer on `listings`, the asset on
 * `properties`. A listing and its property have their own ids (`listings.property_id` links them); every API and
 * URL carries the listing id, and code that needs the property reads `property_id` from the listing.
 *
 * The offer columns of `properties` still exist until PR 5a but are frozen (trigger `properties_offer_frozen`):
 * nothing may write them. The listings module is the only writer of either table; it writes through
 * {@link insertListing} and {@link updateListing}, which send each column to its table.
 */

type Db = Knex | Knex.Transaction;

/** The offer's columns (§40.1a), on `listings`; until OR-0c PR 4 they were double-written on `properties` too. */
export const OFFER_COLUMNS = [
  "organization_id",
  "owner_id",
  "listing_type",
  "rent_period",
  "price",
  "currency",
  "price_state",
  "ownership_status",
  "shared_fraction_numerator",
  "shared_fraction_denominator",
  "shared_co_owners_count",
  "lister_type",
  "registration_fee_exempt",
  "title_ar",
  "title_en",
  "description_ar",
  "description_en",
  "assistant_filled",
  "owner_phone_encrypted",
  "owner_phone_hash",
  "offers_visibility",
  "assigned_supervisor_id",
  "assigned_at",
  "supervisor_changed_by_lister",
  "commission_payer_type",
  "commission_terms_version",
  "commission_terms_accepted_at",
  "commission_rate",
  "status",
  "status_reason",
  "returned_fields",
  "returned_snapshot",
  "review_started_at",
  "review_reminded_at",
  "overdue_reassigned_at",
  "view_count",
  "slug",
  "published_at",
  "created_at",
  "updated_at",
] as const;

const LISTING_ONLY = new Set<string>(OFFER_COLUMNS.filter((c) => c !== "created_at" && c !== "updated_at"));

/** The listing and the property of a listing. */
export interface ListingRef {
  id: number;
  property_id: number;
}

/**
 * Splits a row in the old one-table shape into its listing part and its property part. `created_at` and
 * `updated_at` go to the listing (each table's `updated_at` trigger stamps its own row on a change); `id` and
 * `property_id` are never taken from the input.
 */
export function splitListingColumns(row: Record<string, unknown>): { listing: Record<string, unknown>; property: Record<string, unknown> } {
  const listing: Record<string, unknown> = {};
  const property: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value === undefined || key === "id" || key === "property_id") continue;
    if (LISTING_ONLY.has(key) || key === "created_at" || key === "updated_at") listing[key] = value;
    else property[key] = value;
  }
  return { listing, property };
}

/**
 * Creates a property and its first listing in the caller's transaction and returns both ids. `listing_purpose`
 * and `currency` are set by the listings triggers (purpose from listing type and rent period until 10b; currency
 * from the property's country).
 */
export async function insertListing(db: Db, row: Record<string, unknown>): Promise<ListingRef> {
  const { listing, property } = splitListingColumns(row);
  const [p] = await db("properties").insert(property).returning("id");
  const propertyId = (p as { id: number }).id;
  const [l] = await withOfferRules(async () => await db("listings").insert({ ...listing, property_id: propertyId }).returning("id"));
  return { id: (l as { id: number }).id, property_id: propertyId };
}

/**
 * Writes one listing's columns where they live: the offer to `listings` (a one-lister violation becomes
 * `DuplicateOfferError`), the asset to its property. A write of the offer alone still marks the listing changed.
 */
export async function updateListing(db: Db, ref: ListingRef, update: Record<string, unknown>): Promise<void> {
  const { listing, property } = splitListingColumns(update);
  if (Object.keys(property).length) await db("properties").where({ id: ref.property_id }).update(property);
  if (Object.keys(listing).length) await withOfferRules(async () => await db("listings").where({ id: ref.id }).update(listing));
}

/** A listing's property id, or null when the listing does not exist. */
export async function propertyIdOf(db: Db, listingId: number): Promise<number | null> {
  const row = (await db("listings").where({ id: listingId }).first("property_id")) as { property_id: number } | undefined;
  return row?.property_id ?? null;
}

/** The listing with its property id (for {@link updateListing}); throws when the listing does not exist. */
export async function listingRef(db: Db, listingId: number): Promise<ListingRef> {
  const propertyId = await propertyIdOf(db, listingId);
  if (propertyId === null) throw new Error(`listing ${listingId} not found`);
  return { id: listingId, property_id: propertyId };
}

/** The properties sequence runs this far above the listings one (migration `…_listings_own_ids`). */
export const PROPERTY_ID_GAP = 1_000_000;

/**
 * Puts the two id spaces apart again after a dev or test reseed emptied both tables (`TRUNCATE … RESTART IDENTITY`
 * resets their sequences to 1): listings continue above every id in use and properties a further
 * {@link PROPERTY_ID_GAP} above, so a listing id is never also a property id; the contract check's cut moves to the
 * first new property id. The same rule as the migration that introduced the sequence.
 */
export async function separateListingIds(db: Db): Promise<void> {
  const r = await db.raw<{ rows: Array<{ n: string | number }> }>(
    "SELECT greatest(coalesce((SELECT max(id) FROM listings), 0), coalesce((SELECT max(id) FROM properties), 0)) AS n",
  );
  const top = Number(r.rows[0]?.n ?? 0);
  await db.raw("SELECT setval('listings_id_seq', ?, false)", [top + 1]);
  await db.raw("SELECT setval(pg_get_serial_sequence('properties', 'id'), ?, false)", [top + 1 + PROPERTY_ID_GAP]);
  await db("listing_contract").where({ id: 1 }).update({ first_new_property_id: top + 1 + PROPERTY_ID_GAP, cut_at: db.fn.now() });
}
