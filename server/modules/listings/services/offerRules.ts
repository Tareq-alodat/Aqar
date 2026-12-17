import type { Knex } from "knex";

/**
 * One active lister per property (SPEC §40.1a, owner decisions 2026-12-16 / 2026-12-17). The database enforces it
 * (migration `…_listings_one_lister`: the unique index `listings_one_active_per_kind` and the exclusion constraint
 * `listings_one_active_lister`); this file is the service side: the check before a submit, and the mapping of a
 * violation of either to `409 listing_duplicate_offer`, whichever write path hit it.
 *
 * The answer is one fixed neutral text (i18n `wizard.review.errors.listing_duplicate_offer`) that says nothing about
 * the other listing or its lister (CLAUDE.md rule 2): no id, status, kind or lister ever goes into the error.
 */

type Db = Knex | Knex.Transaction;

/** The statuses that hold a property (§40.1a). */
export const ACTIVE_LISTING_STATUSES = ["pending", "returned", "published", "reserved"] as const;

const CONSTRAINTS: Record<string, string> = {
  // unique_violation on the partial unique index, exclusion_violation on the gist constraint
  listings_one_active_per_kind: "23505",
  listings_one_active_lister: "23P01",
};

/** A save or submit that would give a property a second active listing of one kind, or a second lister. */
export class DuplicateOfferError extends Error {
  readonly code = "listing_duplicate_offer";
  constructor() {
    super("listing_duplicate_offer");
  }
}

/** True for PostgreSQL's error from either one-lister rule (never another unique or exclusion error). */
export function isDuplicateOfferViolation(error: unknown): boolean {
  const e = error as { code?: unknown; constraint?: unknown } | null;
  return typeof e?.constraint === "string" && CONSTRAINTS[e.constraint] !== undefined && CONSTRAINTS[e.constraint] === e.code;
}

/** Runs a write to `listings` and turns a one-lister violation into {@link DuplicateOfferError}. */
export async function withOfferRules<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isDuplicateOfferViolation(error)) throw new DuplicateOfferError();
    throw error;
  }
}

/** The lister of a listing as the constraint sees it: the organization when set, else the member (§40.1a). */
export function listerKeyOf(organizationId: number | null, ownerId: number): string {
  return organizationId !== null ? `o${organizationId}` : `u${ownerId}`;
}

/**
 * Whether another active listing on the property already holds it: the same transaction kind (any lister), or any
 * kind of another lister. The listing being checked (`listingId`) is left out. Read-only; the caller decides.
 */
export async function hasConflictingOffer(
  db: Db,
  listing: { listingId: number; propertyId: number; transactionKind: string; listerKey: string },
): Promise<boolean> {
  const row = await db("listings")
    .where({ property_id: listing.propertyId })
    .whereNot({ id: listing.listingId })
    .whereIn("status", [...ACTIVE_LISTING_STATUSES])
    .where((q) => q.where({ transaction_kind: listing.transactionKind }).orWhereNot({ lister_key: listing.listerKey }))
    .first("id");
  return row !== undefined;
}

/** Throws {@link DuplicateOfferError} when {@link hasConflictingOffer} finds one. */
export async function assertNoConflictingOffer(db: Db, listing: Parameters<typeof hasConflictingOffer>[1]): Promise<void> {
  if (await hasConflictingOffer(db, listing)) throw new DuplicateOfferError();
}
