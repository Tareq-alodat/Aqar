import type { Knex } from "knex";
import type { ListingStatus, ReturnField } from "../../../../app/kernel/shared";
import { hasAtMostDecimals, type DraftView, type SaveStep } from "../../../../app/modules/listings/shared";
import { recordAudit, type AuditValue } from "../../../kernel";
import { getCountrySubmissionInfo } from "../../../kernel";
import { notify } from "../../../kernel";
import type { Actor } from "../../../kernel";
import { canManageListing, listingsWithProperty, refreshListingRisk, runMatchCheck, whereListingInScope } from "../../listings";
import { STAFF_EDIT_STATUSES, staffBlock } from "./staffAccess";
import {
  applyAcceptedPrice,
  applyStep,
  buildView,
  contactFindings,
  fieldFingerprints,
  listingRow,
  recordPriceChange,
  removeImage,
  setImageOrder,
  touchListing,
  type FieldErrors,
  type SubmissionDeps,
} from "../../listings";

/**
 * Staff edits of a listing (SPEC §9, milestone 7d): the assignee or the super_admin changes any field of a
 * pending or published listing in the wizard's steps, never on their own listing. One save is one
 * transaction with one audit entry (changed fields; personal and location fields as "[changed]") and one
 * notification to the lister. The status does not change.
 *
 * **Price:** staff change the price of a **pending** listing directly. A **published** listing's price is
 * the commission base (§19), so staff send a **price proposal** that the lister accepts or declines; price
 * history is written only when it is accepted.
 */

type Db = Knex | Knex.Transaction;

export type StaffEditErrorCode = "not_found" | "own_listing" | "not_assignee" | "not_editable" | "edit_conflict" | "price_needs_proposal" | "invalid_order" | "price_invalid" | "price_unchanged" | "proposal_closed";

export class StaffEditError extends Error {
  constructor(readonly code: StaffEditErrorCode) {
    super(code);
  }
}

export interface StaffSaveInput {
  /** The listing's `updatedAt` the editor started from: a newer save by someone else is a conflict (409). */
  expectedUpdatedAt: string;
  steps: Array<Exclude<SaveStep, { step: "review" | "intake" | "assistant" }>>;
}

interface ScopedRow {
  id: number;
  property_id: number;
  owner_id: number;
  status: ListingStatus;
  assigned_supervisor_id: number | null;
  updated_at: Date;
  title_ar: string | null;
  title_en: string | null;
}

async function editable(trx: Knex.Transaction, actor: Actor, id: number, statuses: readonly ListingStatus[] = STAFF_EDIT_STATUSES): Promise<ScopedRow> {
  const row = (await whereListingInScope(listingsWithProperty(trx).where("l.id", id), actor)
    .first("l.id", "l.property_id", "l.owner_id", "l.status", "l.assigned_supervisor_id", "l.updated_at", "l.title_ar", "l.title_en")
    .forUpdate()) as ScopedRow | undefined;
  if (!row) throw new StaffEditError("not_found");
  const block = staffBlock(actor, row, statuses);
  if (block) throw new StaffEditError(block);
  return row;
}

/** The fields whose change re-runs the match check (SPEC §40.1a): location, address, identifiers, type, area and floor. */
const MATCH_FIELDS: ReadonlySet<ReturnField> = new Set(["location", "address", "identifiers", "type", "features"]);

/** Fields whose values are personal or locate the property: the audit records only that they changed (§9). */
const AUDIT_HIDDEN: ReadonlySet<ReturnField> = new Set(["title", "description", "location", "address", "identifiers", "phone"]);

function auditValues(view: DraftView, fields: ReturnField[]): Record<string, AuditValue> {
  const d = view.details;
  const values: Partial<Record<ReturnField, AuditValue>> = {
    type: [view.propertyType, view.listingType, view.rentPeriod ?? "", d.landZoning ?? ""],
    price: d.price,
    features: [d.areaSqm ?? 0, d.landAreaSqm ?? 0, d.bedrooms ?? 0, d.bathrooms ?? 0, d.floors ?? 0, d.floorNumber ?? 0, d.ageYears ?? 0],
    amenities: d.amenities,
    photos: view.images.map((i) => i.id),
  };
  const out: Record<string, AuditValue> = Object.fromEntries(fields.map((f) => [f, AUDIT_HIDDEN.has(f) ? "[changed]" : (values[f] ?? "[changed]")]));
  // Tenure and service charge (7g) are part of "features"; recorded next to it only when stated, so older entries read the same.
  if (fields.includes("features") && (d.tenure !== null || d.serviceCharge !== null)) {
    out.tenureAndCharge = [d.tenure ?? "", String(d.leaseYearsRemaining ?? ""), String(d.serviceCharge ?? ""), d.serviceChargePeriod ?? ""];
  }
  return out;
}

function changedFields(before: DraftView, after: DraftView): ReturnField[] {
  const a = fieldFingerprints(before, null);
  const b = fieldFingerprints(after, null);
  return (Object.keys(a) as ReturnField[]).filter((k) => a[k] !== b[k]);
}

/** Saves staff changes (one or more wizard steps) in one transaction; returns the new editing view. */
export async function staffSave(deps: SubmissionDeps, actor: Actor, id: number, input: StaffSaveInput, ctx: { ipHash?: string | null } = {}): Promise<{ draft: DraftView; fieldErrors: FieldErrors }> {
  const fieldErrors: FieldErrors = {};
  await deps.db.transaction(async (trx) => {
    const row = await editable(trx, actor, id);
    if (row.updated_at.toISOString() !== new Date(input.expectedUpdatedAt).toISOString()) throw new StaffEditError("edit_conflict");
    const priceChange = input.steps.some((s) => s.step === "details" && s.data.price !== undefined);
    if (priceChange && row.status === "published") throw new StaffEditError("price_needs_proposal");

    const first = await listingRow(trx, id, true);
    const before = await buildView(trx, first!);
    for (const step of input.steps) {
      // Reload between steps: a type change decides which details apply.
      const current = await listingRow(trx, id, true);
      await applyStep(trx, current!, step, fieldErrors);
    }
    const after = await buildView(trx, (await listingRow(trx, id))!);
    const changed = changedFields(before, after);
    if (!changed.length) return;

    if (changed.includes("price") && after.details.price !== null) {
      await recordPriceChange(trx, id, after.details.price, actor.id);
    }
    // Staff edits re-check the risk flags (SPEC §31.1), the listings sharing its parcel too.
    await refreshListingRisk(trx, id, { neighbours: true });
    // An edit of location, type, area or identifiers re-runs the match check (SPEC §40.1a): a published listing
    // edited into a match goes back to `pending` in this transaction.
    if (changed.some((f) => MATCH_FIELDS.has(f))) await runMatchCheck(trx, id, { trigger: "staff_edit" });
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "listing_edited_by_staff",
      entityType: "listing",
      entityId: id,
      before: auditValues(before, changed),
      after: auditValues(after, changed),
      ipHash: ctx.ipHash ?? null,
    });
    // Contact details written in by the edit are flagged like the lister's (SPEC §8.1).
    if (changed.includes("title") || changed.includes("description")) {
      const texts = await listingsWithProperty(trx).where("l.id", id).first("l.title_ar", "l.title_en", "l.description_ar", "l.description_en");
      const findings = contactFindings(texts);
      if (Object.keys(findings).length) await recordAudit(trx, { actorUserId: actor.id, action: "contact_details_detected", entityType: "listing", entityId: id, after: findings });
    }
    await notify(trx, row.owner_id, "listing_edited_by_staff", { type: "listing", id }, { listingId: id, titleAr: after.details.titleAr, titleEn: after.details.titleEn, fields: changed });
  });
  const view = await buildView(deps.db, (await listingRow(deps.db, id))!);
  return { draft: view, fieldErrors };
}

/** Removes a photo of a listing (staff; audited and the lister notified). */
export async function staffRemoveImage(deps: SubmissionDeps, actor: Actor, id: number, imageId: number, ctx: { ipHash?: string | null } = {}): Promise<void> {
  const removed = await deps.db.transaction(async (trx) => {
    const row = await editable(trx, actor, id);
    const img = await removeImage(trx, id, imageId);
    if (!img) throw new StaffEditError("not_found");
    await touchListing(trx, id);
    await recordAudit(trx, { actorUserId: actor.id, action: "listing_edited_by_staff", entityType: "listing", entityId: id, before: { photos: "[changed]" }, after: { photos: "[changed]" }, ipHash: ctx.ipHash ?? null });
    await notify(trx, row.owner_id, "listing_edited_by_staff", { type: "listing", id }, { listingId: id, titleAr: row.title_ar, titleEn: row.title_en, fields: ["photos"] });
    return img;
  });
  await deps.storage.deleteUrl(removed.url);
  await deps.storage.deleteUrl(removed.thumbnail_url);
}

/** Sets the photo order of a listing (staff; audited, the lister notified). */
export async function staffReorderImages(deps: SubmissionDeps, actor: Actor, id: number, ids: number[], ctx: { ipHash?: string | null } = {}): Promise<void> {
  await deps.db.transaction(async (trx) => {
    const row = await editable(trx, actor, id);
    if (!(await setImageOrder(trx, id, ids))) throw new StaffEditError("invalid_order");
    await touchListing(trx, id);
    await recordAudit(trx, { actorUserId: actor.id, action: "listing_edited_by_staff", entityType: "listing", entityId: id, before: { photos: "[changed]" }, after: { photos: ids }, ipHash: ctx.ipHash ?? null });
    await notify(trx, row.owner_id, "listing_edited_by_staff", { type: "listing", id }, { listingId: id, titleAr: row.title_ar, titleEn: row.title_en, fields: ["photos"] });
  });
}

// ── Price proposals (published listings) ─────────────────────────────────────

export interface PriceProposalView {
  id: number;
  listingId: number;
  titleAr: string | null;
  titleEn: string | null;
  oldPrice: number;
  proposedPrice: number;
  currency: string;
  currencyDecimals: number;
  listingType: string;
  rentPeriod: string | null;
  reason: string;
  status: "pending" | "accepted" | "declined" | "superseded" | "withdrawn";
  createdAt: string;
  decidedAt: string | null;
}

/**
 * Staff propose a new price for a published listing (the assignee or the super_admin). A newer proposal
 * supersedes an open one. The lister is notified; nothing changes until they accept.
 */
export async function proposePrice(db: Knex, actor: Actor, id: number, input: { price: number; reason: string }, ctx: { ipHash?: string | null } = {}): Promise<{ id: number }> {
  return db.transaction(async (trx) => {
    const row = await editable(trx, actor, id, ["published"]);
    const listing = await listingsWithProperty(trx).where("l.id", id).first("l.price", "l.currency", "p.country_code");
    const info = await getCountrySubmissionInfo(trx, String(listing.country_code).trim());
    if (!info || input.price <= 0 || !hasAtMostDecimals(input.price, info.currencyDecimals)) throw new StaffEditError("price_invalid");
    const oldPrice = Number(listing.price ?? 0);
    if (oldPrice === input.price) throw new StaffEditError("price_unchanged");
    await trx("listing_price_proposals").where({ listing_id: id, status: "pending" }).update({ status: "superseded", decided_at: trx.fn.now() });
    const [p] = await trx("listing_price_proposals")
      .insert({ listing_id: id, property_id: row.property_id, proposed_by: actor.id, old_price: oldPrice, proposed_price: input.price, currency: String(listing.currency).trim(), reason: input.reason.trim() })
      .returning("id");
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "price_proposal_created",
      entityType: "listing",
      entityId: id,
      before: { price: oldPrice },
      after: { proposed_price: input.price, proposal_id: p.id },
      reason: input.reason.trim(),
      ipHash: ctx.ipHash ?? null,
    });
    await notify(trx, row.owner_id, "price_proposal", { type: "price_proposal", id: p.id }, { listingId: id, titleAr: row.title_ar, titleEn: row.title_en, reason: input.reason.trim() });
    return { id: p.id as number };
  });
}

function toProposalView(r: Record<string, unknown>): PriceProposalView {
  return {
    id: r.id as number,
    listingId: r.listing_id as number,
    titleAr: r.title_ar as string | null,
    titleEn: r.title_en as string | null,
    oldPrice: Number(r.old_price),
    proposedPrice: Number(r.proposed_price),
    currency: String(r.currency).trim(),
    currencyDecimals: r.currency_decimals as number,
    listingType: r.listing_type as string,
    rentPeriod: r.rent_period as string | null,
    reason: r.reason as string,
    status: r.status as PriceProposalView["status"],
    createdAt: new Date(r.created_at as Date).toISOString(),
    decidedAt: r.decided_at ? new Date(r.decided_at as Date).toISOString() : null,
  };
}

const proposalQuery = (db: Db) =>
  listingsWithProperty(db)
    .join("listing_price_proposals as pp", "pp.listing_id", "l.id")
    .join("countries as c", "c.code", "p.country_code")
    .select("pp.*", "l.title_ar", "l.title_en", "l.owner_id", "l.organization_id", "l.listing_type", "l.rent_period", "c.currency_decimals");

/** A price proposal for the lister: the holder, or any active member of the listing's organization (anyone else: not found). */
export async function getProposalForLister(db: Knex, userId: number, proposalId: number): Promise<PriceProposalView> {
  const r = await proposalQuery(db).where("pp.id", proposalId).first();
  if (!r || !(await canManageListing(db, { id: userId }, r))) throw new StaffEditError("not_found");
  return toProposalView(r);
}

/** The open proposals and the latest decisions for a listing in the back office (scope checked by the caller). */
export async function listingProposals(db: Knex, id: number): Promise<PriceProposalView[]> {
  return (await proposalQuery(db).where("pp.listing_id", id).orderBy("pp.id", "desc").limit(5)).map(toProposalView);
}

/**
 * The lister accepts or declines a price proposal. Accepting changes the price (still published: the price
 * came from AQAR, so it is not re-reviewed) and writes price history; both are audited and the proposer is
 * notified.
 */
export async function decideProposal(db: Knex, userId: number, proposalId: number, accept: boolean): Promise<void> {
  await db.transaction(async (trx) => {
    const p = await listingsWithProperty(trx)
      .join("listing_price_proposals as pp", "pp.listing_id", "l.id")
      .where("pp.id", proposalId)
      .forUpdate()
      .first("pp.id", "pp.listing_id", "pp.status", "pp.proposed_price", "pp.old_price", "pp.currency", "pp.proposed_by", "l.owner_id", "l.organization_id", "l.status as listing_status", "l.title_ar", "l.title_en");
    if (!p || !(await canManageListing(trx, { id: userId }, p))) throw new StaffEditError("not_found");
    if (p.status !== "pending" || (accept && p.listing_status !== "published")) throw new StaffEditError("proposal_closed");
    await trx("listing_price_proposals").where({ id: proposalId }).update({ status: accept ? "accepted" : "declined", decided_by: userId, decided_at: trx.fn.now() });
    if (accept) {
      await applyAcceptedPrice(trx, p.listing_id, p.proposed_price, p.currency, userId);
      // A new price re-checks the price against the DLS administrative value (SPEC §31.2).
      await refreshListingRisk(trx, p.listing_id);
    }
    await recordAudit(trx, {
      actorUserId: userId,
      action: accept ? "price_proposal_accepted" : "price_proposal_declined",
      entityType: "listing",
      entityId: p.listing_id,
      before: { price: Number(p.old_price) },
      after: { price: accept ? Number(p.proposed_price) : Number(p.old_price), proposal_id: proposalId },
    });
    await notify(trx, p.proposed_by, accept ? "price_proposal_accepted" : "price_proposal_declined", { type: "listing", id: p.listing_id }, {
      listingId: p.listing_id,
      titleAr: p.title_ar,
      titleEn: p.title_en,
    });
  });
}
