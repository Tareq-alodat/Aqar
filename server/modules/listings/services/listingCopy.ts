import type { Knex } from "knex";
import { withOfferRules } from "./offerRules";

/**
 * The OR-0a double write (SPEC §40.1a, "expand"): until OR-0c the offer's columns live on `properties` **and** on
 * `listings`, and the listings module — the only writer of either table — copies every change it makes to
 * `properties` into `listings` in the same transaction by calling {@link syncListings} right after the write.
 * Nothing reads `listings` yet (OR-0b switches the readers module by module); a DB test checks that the copies
 * agree after every write (`listingCopy.db.test.ts`, and the check every DB test file runs at its end).
 *
 * A listing has the id of its property in OR-0a (one listing per property), so the copy is keyed on that id.
 */

type Db = Knex | Knex.Transaction;

/** The offer's columns of `properties` that `listings` holds (§40.1a); `listing_purpose` is derived below. */
export const LISTING_COPY_COLUMNS = [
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

/**
 * The transaction kind's purpose from today's columns (§40.1a): sale → sale; exchange → exchange; rent by the day
 * or the week → short-term rent; monthly or yearly rent → annual lease. Until milestone 10b asks the purpose, the
 * wizard keeps asking listing type and rent period and the purpose is derived the same way.
 */
const PURPOSE_SQL = `CASE p.listing_type
    WHEN 'sale' THEN 'sale'
    WHEN 'exchange' THEN 'exchange'
    WHEN 'rent' THEN CASE WHEN p.rent_period IN ('daily', 'weekly') THEN 'short_term_rent' ELSE 'annual_lease' END
  END`;

const COLUMNS = LISTING_COPY_COLUMNS.join(", ");
const SELECTED = LISTING_COPY_COLUMNS.map((c) => `p.${c}`).join(", ");
const UPDATES = [...LISTING_COPY_COLUMNS, "listing_purpose"].map((c) => `${c} = EXCLUDED.${c}`).join(", ");

/**
 * Copies the given properties' offer columns into their listings (inserting the listing of a new property), in
 * the caller's transaction. Call it after every write to `properties`. A deleted property's listing goes with it
 * (`listings.property_id … ON DELETE CASCADE`). Without ids it copies every property (the seeds).
 */
export async function syncListings(db: Db, ids?: readonly number[]): Promise<void> {
  if (ids && !ids.length) return;
  const where = ids ? "WHERE p.id = ANY(?::int[])" : "";
  // A copy that would give a property a second active lister or kind is refused as `listing_duplicate_offer` (§40.1a).
  await withOfferRules(() =>
    db.raw(
      `INSERT INTO listings (id, property_id, listing_purpose, ${COLUMNS})
     SELECT p.id, p.id, ${PURPOSE_SQL}, ${SELECTED}
       FROM properties p ${where}
      ORDER BY p.id
     ON CONFLICT (id) DO UPDATE SET ${UPDATES}`,
      ids ? [[...ids]] : [],
    ),
  );
}

/** One property id. */
export const syncListing = (db: Db, id: number): Promise<void> => syncListings(db, [id]);
