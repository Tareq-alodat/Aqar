import type { Knex } from "knex";
import type { ListingStatus } from "../../../../app/kernel/shared";
import type { LandZoning, PropertyType } from "../../../../app/modules/listings/shared";
import { recordStatusChange } from "../../../kernel";
import { syncListing, syncListings } from "./listingCopy";
import { clearedForType } from "./submissionService";

/**
 * The listing owner's write functions for other modules (docs/architecture/modules.md §3.2): moderation changes
 * a listing only through these, never with its own SQL on `properties` or `price_history`. Every function takes
 * the caller's transaction (or `Knex` for a single statement) and runs inside it, so a decision stays one
 * transaction. They write the listing's columns (and, where noted, `status_history`); audit entries and
 * notifications stay with the caller, whose text and reasons are specific to the action.
 */

type Db = Knex | Knex.Transaction;

// ── Assignment ───────────────────────────────────────────────────────────────

/**
 * Sets the listing's supervisor (null = the super_admin's queue) and when it was assigned. With `changedByLister`
 * the listing also records that the lister used their one change of supervisor (SPEC §4.2).
 */
export async function setListingAssignee(db: Db, id: number, to: number | null, opts: { changedByLister?: boolean } = {}): Promise<void> {
  await db("properties")
    .where({ id })
    .update({
      assigned_supervisor_id: to,
      assigned_at: to === null ? null : db.fn.now(),
      ...(opts.changedByLister ? { supervisor_changed_by_lister: true } : {}),
    });
  await syncListing(db, id);
}

// ── The review clock (SPEC §4.2 B) ──────────────────────────────────────────

export interface DueReview {
  id: number;
  assigned_supervisor_id: number | null;
  title_ar: string | null;
  title_en: string | null;
}

/**
 * Marks the given pending listings as reminded (their review has waited one deadline) and returns the ones it
 * marked, for the reminder notifications. The caller decides which are due (the deadline is a country setting);
 * a listing that was reminded or decided since is skipped, so a reminder is sent once.
 */
export async function markReviewReminded(trx: Knex.Transaction, ids: number[]): Promise<DueReview[]> {
  if (!ids.length) return [];
  const r = await trx.raw<{ rows: DueReview[] }>(
    `UPDATE properties SET review_reminded_at = now()
      WHERE id = ANY(?::int[]) AND status = 'pending' AND review_reminded_at IS NULL
      RETURNING id, assigned_supervisor_id, title_ar, title_en`,
    [ids],
  );
  await syncListings(trx, r.rows.map((row) => row.id));
  return r.rows;
}

/** Marks a listing as handled by the overdue reassignment (once per submission). */
export async function markOverdueReassigned(trx: Knex.Transaction, id: number): Promise<void> {
  await trx("properties").where({ id }).update({ overdue_reassigned_at: trx.fn.now() });
  await syncListing(trx, id);
}

// ── Review decisions (SPEC §4.2) ─────────────────────────────────────────────

export type ReviewDecision =
  | { kind: "publish" }
  | { kind: "reject"; reason: string }
  | { kind: "return"; reason: string; fields: string[]; snapshot: Record<string, unknown> };

/** The status a decision leads to. */
export const decisionStatus = (decision: ReviewDecision): Extract<ListingStatus, "published" | "rejected" | "returned"> =>
  decision.kind === "publish" ? "published" : decision.kind === "reject" ? "rejected" : "returned";

/**
 * The columns a decision writes: the new status and the reset rules for the reason and the returned-for-changes
 * fields. Publishing also keeps the first publication date (the location-review risk flag is resolved by the approval, SPEC §31).
 */
export function reviewDecisionColumns(decision: ReviewDecision, trx: Pick<Knex, "raw">): Record<string, unknown> {
  switch (decision.kind) {
    case "publish":
      return {
        status: "published",
        published_at: trx.raw("COALESCE(published_at, now())"),
        status_reason: null,
        returned_fields: null,
        returned_snapshot: null,
      };
    case "reject":
      return { status: "rejected", status_reason: decision.reason, returned_fields: null, returned_snapshot: null };
    case "return":
      return { status: "returned", status_reason: decision.reason, returned_fields: decision.fields, returned_snapshot: JSON.stringify(decision.snapshot) };
  }
}

/**
 * Applies a review decision to a listing and writes its `status_history` row (SPEC §26: every status change is
 * recorded), from the status read under the row lock. The caller has already locked and checked the listing
 * (who may decide, that it is pending); this does not decide whether the decision is allowed.
 */
export async function applyReviewDecision(trx: Knex.Transaction, id: number, decision: ReviewDecision, actorUserId: number): Promise<void> {
  const current = await trx("listings as l").join("properties as p", "p.id", "l.property_id").where("l.id", id).forUpdate().first("l.status");
  if (!current) throw new Error(`listing ${id} not found`);
  await trx("properties").where({ id }).update(reviewDecisionColumns(decision, trx));
  await syncListing(trx, id);
  await recordStatusChange(trx, {
    entityType: "listing",
    entityId: id,
    from: current.status,
    to: decisionStatus(decision),
    actorUserId,
    ...(decision.kind === "publish" ? {} : { reason: decision.reason }),
  });
}

// ── Type correction (SPEC §4.1) ─────────────────────────────────────────────

/** The columns a type correction writes; a changed type also clears the fields the new type does not have. */
export function typeCorrectionColumns(previousType: PropertyType, next: { propertyType: PropertyType; landZoning: LandZoning | null }): Record<string, unknown> {
  return {
    ...(next.propertyType !== previousType ? clearedForType(next.propertyType) : {}),
    property_type: next.propertyType,
    land_zoning: next.landZoning,
  };
}

/** Sets the corrected property type and land zoning (`landZoning` is already null for other types); the caller resolves the type-review flag. */
export async function setListingType(trx: Knex.Transaction, id: number, previousType: PropertyType, next: { propertyType: PropertyType; landZoning: LandZoning | null }): Promise<void> {
  await trx("properties").where({ id }).update(typeCorrectionColumns(previousType, next));
  await syncListing(trx, id);
}

// ── Price history (SPEC §12) ─────────────────────────────────────────────────

/** Adds a price-history row at the listing's own currency (the price itself was already saved by the edit). */
export async function recordPriceChange(trx: Knex.Transaction, id: number, price: number | string, changedBy: number): Promise<void> {
  const listing = await trx("listings").where({ id }).first("currency", "property_id");
  await trx("price_history").insert({ listing_id: id, property_id: listing.property_id, price, currency: String(listing.currency).trim(), changed_by: changedBy });
}

/** The lister accepted a price proposal: the new asking price and its price-history row (in `currency`, the proposal's). */
export async function applyAcceptedPrice(trx: Knex.Transaction, id: number, price: number | string, currency: string, changedBy: number): Promise<void> {
  await trx("properties").where({ id }).update({ price });
  await syncListing(trx, id);
  const { property_id } = await trx("listings").where({ id }).first("property_id");
  await trx("price_history").insert({ listing_id: id, property_id, price, currency: String(currency).trim(), changed_by: changedBy });
}

// ── Touch ────────────────────────────────────────────────────────────────────

/** Marks the listing as changed (`updated_at`), for edits that do not touch its own columns, such as a photo change by staff. */
export async function touchListing(trx: Knex.Transaction, id: number): Promise<void> {
  await trx("properties").where({ id }).update({ updated_at: trx.fn.now() });
  await syncListing(trx, id);
}
