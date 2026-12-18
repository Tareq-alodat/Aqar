import type { Knex } from "knex";
import type { ListingStatus } from "../../../../app/kernel/shared";
import { DUPLICATE_MATCH_FLAG, type DuplicateMatchDecision } from "../../../../app/modules/risk/shared";
import { notify, recordAudit, type Actor } from "../../../kernel";
import {
  applyReviewDecision,
  DuplicateOfferError,
  findPropertyMatches,
  linkSameListerListing,
  listingsWithProperty,
  MATCH_RETURN_REASON,
  matchCheckEnabled,
  otherListerMatches,
  PropertyLinkError,
  whereListingInScope,
  type MatchBasis,
  type MatchKind,
} from "../../listings";
import { decideDuplicateMatchFlag, dismissedMatchIds, hasOpenDuplicateMatch, RiskFlagError } from "../../risk";
import { ModerationError } from "./moderationService";
import { staffBlock } from "./staffAccess";

/**
 * The duplicate-match screen (SPEC §40.1a, OR-0c PR 6; flag `duplicate_match_check`): a panel of the listing's review
 * page, for the supervisor in scope and the super_admin. It shows, computed now by the listings module's one match
 * function:
 * - **another lister's** matching listings (staff only): those in the actor's scope by id and status, the rest only
 *   counted (like the identifier matches, §2.4). Never joined: the only actions are the decisions below.
 * - **the same lister's** other matching properties, which staff may join ("link to this property").
 *
 * The decisions that clear the blocking `duplicate_match` flag (no other action clears it):
 * - **different property:** the flag is dismissed; the matched listings are left out of later checks;
 * - **same property:** the flag is resolved and the listing (pending) is returned to its lister with one fixed
 *   neutral reason that says nothing about the other listing or its lister; no field has to change before the
 *   resubmit, which runs the check again;
 * - the listing transfer (OR-0c PR 7, flag `listing_transfer`) and the lister's transfer request (PR 6b) come later.
 */

type Db = Knex | Knex.Transaction;

export interface MatchLine {
  listingId: number;
  status: ListingStatus;
  kind: MatchKind;
  basis: MatchBasis;
}

export interface DuplicateMatchesView {
  /** The listing has an open `duplicate_match` flag. */
  flagOpen: boolean;
  /** Another lister's active listings that match now, in the actor's scope. */
  others: MatchLine[];
  /** Another lister's matching listings outside the actor's scope: counted only. */
  othersElsewhere: number;
  /** The same lister's other matching properties (one listing each), in scope: these may be joined. */
  own: MatchLine[];
  /** The actor may decide the flag (assignee or super_admin, never their own listing). */
  canDecide: boolean;
  /** "Same property" needs a pending listing (it is returned to the lister). */
  canReturn: boolean;
}

interface Row {
  id: number;
  property_id: number;
  owner_id: number;
  status: ListingStatus;
  assigned_supervisor_id: number | null;
  title_ar: string | null;
  title_en: string | null;
  country_code: string;
}

async function scoped(db: Db, actor: Actor, id: number, lock = false): Promise<Row> {
  const q = whereListingInScope(listingsWithProperty(db).where("l.id", id), actor).first(
    "l.id",
    "l.property_id",
    "l.owner_id",
    "l.status",
    "l.assigned_supervisor_id",
    "l.title_ar",
    "l.title_en",
    "p.country_code",
  );
  if (lock) q.forUpdate();
  const row = (await q) as Row | undefined;
  // Off, the screen and its actions do not exist (SPEC §32): the same answer as an unknown listing.
  if (!row || !matchCheckEnabled(row.country_code)) throw new ModerationError("not_found");
  return row;
}

async function inScope(db: Db, actor: Actor, ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  return new Set((await whereListingInScope(listingsWithProperty(db).whereIn("l.id", ids), actor).pluck("l.id")) as number[]);
}

/** The listing's matches as the actor may see them; `null` while the match check is off for its country. */
export async function duplicateMatches(db: Knex, actor: Actor, id: number): Promise<DuplicateMatchesView | null> {
  let row: Row;
  try {
    row = await scoped(db, actor, id);
  } catch (error) {
    if (error instanceof ModerationError && error.code === "not_found") {
      // In scope but switched off: no panel. Out of scope: the caller (the review) has already answered not found.
      return null;
    }
    throw error;
  }
  const { matches } = await findPropertyMatches(db, id);
  const others = otherListerMatches(matches, await dismissedMatchIds(db, id));
  const ownByProperty = new Map<number, (typeof matches)[number]>();
  for (const m of matches) if (m.sameLister && !ownByProperty.has(m.propertyId)) ownByProperty.set(m.propertyId, m);
  const own = [...ownByProperty.values()];
  const visible = await inScope(db, actor, [...others, ...own].map((m) => m.listingId));
  const line = (m: (typeof matches)[number]): MatchLine => ({ listingId: m.listingId, status: m.status, kind: m.kind, basis: m.basis });
  const block = staffBlock(actor, row);
  return {
    flagOpen: await hasOpenDuplicateMatch(db, id),
    others: others.filter((m) => visible.has(m.listingId)).map(line),
    othersElsewhere: others.filter((m) => !visible.has(m.listingId)).length,
    own: own.filter((m) => visible.has(m.listingId)).map(line),
    canDecide: block === null,
    canReturn: block === null && row.status === "pending",
  };
}

const flagError = (error: unknown): never => {
  if (error instanceof RiskFlagError) throw new ModerationError(error.code === "not_found" ? "not_found" : "flag_not_open");
  throw error;
};

/**
 * A staff decision on the listing's open `duplicate_match` flag (SPEC §40.1a), in one transaction with its audit
 * entry; "same property" also returns the listing to its lister (status history, notification with the neutral text).
 */
export async function decideDuplicateMatch(
  db: Knex,
  actor: Actor,
  id: number,
  input: { decision: DuplicateMatchDecision; reason: string },
  ctx: { ipHash?: string | null } = {},
): Promise<void> {
  const reason = input.reason.trim();
  if (!reason) throw new ModerationError("reason_required");
  await db.transaction(async (trx) => {
    const row = await scoped(trx, actor, id, true);
    const block = staffBlock(actor, row);
    if (block) throw new ModerationError(block === "not_editable" ? "not_pending" : block);
    if (input.decision === "same_property" && row.status !== "pending") throw new ModerationError("not_pending");
    const flagId = await decideDuplicateMatchFlag(trx, { listingId: id, actorId: actor.id, decision: input.decision, reason }, ctx).catch(flagError);
    if (input.decision === "same_property") {
      await applyReviewDecision(trx, id, { kind: "return", reason: MATCH_RETURN_REASON, fields: [], snapshot: {} }, actor.id);
      await notify(trx, row.owner_id, "listing_returned_for_match", { type: "listing", id }, { listingId: id, titleAr: row.title_ar, titleEn: row.title_en });
    }
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "duplicate_match_decided",
      entityType: "listing",
      entityId: id,
      before: { flag_id: flagId, status: row.status },
      after: { decision: input.decision, flag: DUPLICATE_MATCH_FLAG, status: input.decision === "same_property" ? "returned" : row.status },
      reason,
      ipHash: ctx.ipHash ?? null,
    });
  });
}

/**
 * The duplicate-match screen's link (SPEC §40.1a): joins the listing to the property of another listing **of the same
 * lister** (both in the actor's scope; assignee or super_admin; never their own). Refused across listers, for a
 * listing with asking-price snapshots (they keep their property), and when the property already has an active
 * listing of the same kind (409 `listing_duplicate_offer`).
 */
export async function linkToSameListerProperty(db: Knex, actor: Actor, id: number, input: { targetListingId: number; reason: string }, ctx: { ipHash?: string | null } = {}): Promise<number> {
  const reason = input.reason.trim();
  if (!reason) throw new ModerationError("reason_required");
  return db.transaction(async (trx) => {
    const row = await scoped(trx, actor, id, true);
    const block = staffBlock(actor, row);
    if (block) throw new ModerationError(block === "not_editable" ? "not_pending" : block);
    // The target must be one the actor sees; an out-of-scope or unknown one is not found.
    const target = await whereListingInScope(listingsWithProperty(trx).where("l.id", input.targetListingId), actor).first("l.id");
    if (!target) throw new ModerationError("not_found");
    try {
      return await linkSameListerListing(trx, id, input.targetListingId, actor.id, reason, ctx);
    } catch (error) {
      if (error instanceof PropertyLinkError) throw new ModerationError(error.code);
      if (error instanceof DuplicateOfferError) throw new ModerationError("listing_duplicate_offer");
      throw error;
    }
  });
}
