import type { Knex } from "knex";
import { OPEN_LISTING_STATUSES, RETURN_FIELD_KEYS, type ListingStatus, type ListingType, type RentPeriod, type ReturnField, type Role } from "../../../../app/kernel/shared";
import { type PropertyType } from "../../../../app/modules/listings/shared";
import { detectContacts, type ContactKind } from "../../../../app/modules/listings/shared";
import type { AddressVisibility } from "../../../../app/kernel/shared";
import type { LicenseStatus } from "../../../../app/modules/organizations/shared";
import type { DraftView } from "../../../../app/modules/listings/shared";
import type { Secrets } from "../../../kernel";
import { recordAudit } from "../../../kernel";
import { getCountryAddressFields } from "../../geo";
import { decrypt } from "../../../kernel";
import { organizationCards, organizationLicense, type OrganizationLicense } from "../../organizations";
import { notify } from "../../../kernel";
import { listAssignable, type Actor, type AssignableSupervisor } from "../../../kernel";
import { isOwnListing, listingsWithProperty, whereListingInScope } from "../../listings";
import { applyReviewDecision, CONTACT_TEXT_FIELDS, fieldFingerprints, listingViewById, setListingType, type ContactTextField } from "../../listings";
import { allowedRentPeriods, typeConfig, type LandZoning } from "../../../../app/modules/listings/shared";
import { STAFF_EDIT_STATUSES, staffBlock } from "./staffAccess";
import { identifierReview, NEEDS_DLS_NUMBERS_SQL, refreshListingRisk, runMatchCheck, type IdentifierReview } from "../../listings";
import { decideFlag, whereOpenFlag, listingFlags, openFlagsByListing, openFlagsOf, raiseStaffFlag, resolveOpenFlags, RiskFlagError } from "../../risk";
import {
  blocksBulkApprove,
  DUPLICATE_MATCH_FLAG,
  LOCATION_CHECKED,
  RENEWAL_CHECKED,
  TYPE_CORRECTED,
  type RiskFlagLevel,
  type RiskFlagType,
  type RiskFlagView,
} from "../../../../app/modules/risk/shared";
import { getIdentifierScheme } from "../../listings";
import type { Furnished } from "../../../../app/kernel/shared";

/**
 * Listing moderation (SPEC §4.2, §8.1, §9, §26): the review queues, the review
 * screen and the decisions. Scope comes from `scopeService` only — an
 * out-of-scope listing is not found. Staff never act on their own listing,
 * and only the assigned supervisor (or the super_admin) decides. Each decision
 * updates the listing, writes `status_history` and `audit_log` and notifies the
 * lister in one transaction.
 */

type Db = Knex | Knex.Transaction;

export type ModerationErrorCode =
  | "not_found"
  | "forbidden"
  | "own_listing"
  | "not_assignee"
  | "not_pending"
  | "reason_required"
  | "fields_required"
  | "confirm_location"
  | "confirm_contact_details"
  | "confirm_license"
  | "confirm_danger"
  | "danger_note_required"
  | "flag_open"
  | "flag_not_open"
  | "type_conflict"
  | "invalid_input"
  // OR-0c (SPEC §40.1a): an open match blocks approval; a match is cleared only by its own decisions.
  | "duplicate_match"
  | "needs_match_decision"
  | "has_history"
  | "same_property"
  | "not_same_lister"
  | "listing_duplicate_offer";

export class ModerationError extends Error {
  constructor(readonly code: ModerationErrorCode) {
    super(code);
  }
}

export const QUEUES = ["mine", "all", "unassigned"] as const;
export type Queue = (typeof QUEUES)[number];
/** `pending`: the moderation queue; `open`: the actor's own workload (every open listing assigned to them, `mine` only). */
export const QUEUE_STATUSES = ["pending", "open"] as const;
export type QueueStatus = (typeof QUEUE_STATUSES)[number];

const isStaff = (role: Role) => role === "super_admin" || role === "supervisor";

/** Contact details found in a text: kinds and positions, for highlighting on the review screen. */
export interface ContactSpan {
  kind: ContactKind;
  start: number;
  end: number;
}

function contactSpans(texts: Record<ContactTextField, string | null>): Partial<Record<ContactTextField, ContactSpan[]>> {
  const out: Partial<Record<ContactTextField, ContactSpan[]>> = {};
  for (const f of CONTACT_TEXT_FIELDS) {
    const found = detectContacts(texts[f] ?? "");
    if (found.length) out[f] = found.map(({ kind, start, end }) => ({ kind, start, end }));
  }
  return out;
}

// ── Queue ───────────────────────────────────────────────────────────────────

export interface QueueItem {
  id: number;
  titleAr: string | null;
  titleEn: string | null;
  propertyType: PropertyType;
  status: ListingStatus;
  updatedAt: string;
  /** Open risk flags (SPEC §31), most serious first: staff only. */
  riskFlags: Array<{ type: RiskFlagType; level: RiskFlagLevel }>;
  /** DLS numbers missing (SPEC §2.4): not a risk flag, the lister is told about it. */
  needsDlsNumbers: boolean;
  listingType: ListingType;
  rentPeriod: RentPeriod | null;
  price: number | null;
  currency: string;
  currencyDecimals: number;
  thumbnailUrl: string | null;
  submitter: { name: string; role: Role };
  areaAr: string | null;
  areaEn: string | null;
  assignee: { id: number; name: string } | null;
  submittedAt: string;
  waitingHours: number;
  overdue: boolean;
  contactDetails: boolean;
  resubmitted: boolean;
}

export interface QueueResult {
  queue: Queue;
  status: QueueStatus;
  items: QueueItem[];
  total: number;
  page: number;
  pageSize: number;
}

const PAGE_SIZE = 20;

/** Submitted = when the review clock started (submission or resubmission, SPEC §4.2 B3). */
const SUBMITTED_AT = `COALESCE(l.review_started_at, (SELECT max(h.created_at) FROM status_history h
  WHERE h.entity_type = 'listing' AND h.entity_id = l.id AND h.to_status = 'pending'), l.updated_at) AS submitted_at`;

/**
 * Pending listings for review, oldest first (SPEC §9):
 * - `mine`: assigned to the actor (a supervisor's default);
 * - `all`: every pending listing the actor may see (the super_admin: all; a supervisor: their scope);
 * - `unassigned`: the super_admin's queue (`assigned_supervisor_id IS NULL`), super_admin only.
 * `supervisorId` filters by assignee (super_admin only); `flag: "duplicate_match"` keeps only the listings set aside by
 * an open match (the detailed-review list, SPEC §40.1a).
 * `status: "open"` (with `mine` only) lists every open listing assigned to the actor instead
 * (OPEN_LISTING_STATUSES), most recently updated first: a workload view, not a queue to clear.
 */
export async function listQueue(
  db: Db,
  actor: Actor,
  opts: { queue?: Queue; status?: QueueStatus; supervisorId?: number | null; page?: number; now?: Date; flag?: typeof DUPLICATE_MATCH_FLAG } = {},
): Promise<QueueResult> {
  if (!isStaff(actor.role)) throw new ModerationError("forbidden");
  const queue: Queue = opts.queue ?? (actor.role === "super_admin" ? "all" : "mine");
  if (queue === "unassigned" && actor.role !== "super_admin") throw new ModerationError("forbidden");
  if (opts.supervisorId && actor.role !== "super_admin") throw new ModerationError("forbidden");
  const status: QueueStatus = opts.status ?? "pending";
  if (status === "open" && (queue !== "mine" || opts.supervisorId)) throw new ModerationError("invalid_input");
  const page = Math.max(1, opts.page ?? 1);
  const now = opts.now ?? new Date();

  const base = () => {
    const q = whereListingInScope(listingsWithProperty(db), actor);
    if (status === "open") q.whereIn("l.status", [...OPEN_LISTING_STATUSES]);
    else q.where("l.status", "pending");
    if (queue === "mine") q.where("l.assigned_supervisor_id", actor.id);
    if (queue === "unassigned") q.whereNull("l.assigned_supervisor_id");
    if (opts.supervisorId) q.where("l.assigned_supervisor_id", opts.supervisorId);
    // The detailed-review list (SPEC §40.1a): set aside by an open match.
    if (opts.flag) whereOpenFlag(q, opts.flag);
    return q;
  };
  const [rows, total] = await Promise.all([
    base()
      .join("users as o", "o.id", "l.owner_id")
      .join("countries as c", "c.code", "p.country_code")
      .leftJoin("admin_areas as a", "a.id", "p.admin_area_id")
      .leftJoin("users as s", "s.id", "l.assigned_supervisor_id")
      .select(
        "l.id",
        "l.title_ar",
        "l.title_en",
        "l.description_ar",
        "l.description_en",
        "p.property_type",
        "l.status",
        "l.updated_at",
        db.raw(`${NEEDS_DLS_NUMBERS_SQL} AS needs_dls_numbers`),
        "l.listing_type",
        "l.rent_period",
        "l.price",
        "l.currency",
        "c.currency_decimals",
        "c.review_deadline_hours",
        "o.name as owner_name",
        "o.role as owner_role",
        "a.name_ar as area_ar",
        "a.name_en as area_en",
        "s.id as assignee_id",
        "s.name as assignee_name",
        // Submitted = the latest move to `pending` (submission or resubmission).
        db.raw(SUBMITTED_AT),
        db.raw(`EXISTS (SELECT 1 FROM status_history h WHERE h.entity_type = 'listing' AND h.entity_id = l.id AND h.from_status = 'returned') AS resubmitted`),
        db.raw("(SELECT i.thumbnail_url FROM property_images i WHERE i.listing_id = l.id AND i.kind = 'photo' ORDER BY i.order_index LIMIT 1) AS thumbnail_url"),
      )
      .modify((q) => {
        if (status === "open") q.orderBy("l.updated_at", "desc").orderBy("l.id", "desc");
        else q.orderBy("submitted_at", "asc").orderBy("l.id", "asc");
      })
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    base().count({ n: "*" }).first(),
  ]);

  const flags = await openFlagsByListing(
    db,
    rows.map((r: Record<string, unknown>) => r.id as number),
  );
  const items = rows.map((r: Record<string, unknown>) => {
    const submitted = new Date(r.submitted_at as string | Date);
    const waitingHours = Math.max(0, (now.getTime() - submitted.getTime()) / 3_600_000);
    const spans = contactSpans({
      title_ar: r.title_ar as string | null,
      title_en: r.title_en as string | null,
      description_ar: r.description_ar as string | null,
      description_en: r.description_en as string | null,
    });
    return {
      id: r.id as number,
      titleAr: r.title_ar as string | null,
      titleEn: r.title_en as string | null,
      propertyType: r.property_type as PropertyType,
      status: r.status as ListingStatus,
      updatedAt: new Date(r.updated_at as string | Date).toISOString(),
      riskFlags: flags.get(r.id as number) ?? [],
      needsDlsNumbers: Boolean(r.needs_dls_numbers),
      listingType: r.listing_type as ListingType,
      rentPeriod: r.rent_period as RentPeriod | null,
      price: r.price === null ? null : Number(r.price),
      currency: String(r.currency).trim(),
      currencyDecimals: r.currency_decimals as number,
      thumbnailUrl: r.thumbnail_url as string | null,
      submitter: { name: r.owner_name as string, role: r.owner_role as Role },
      areaAr: r.area_ar as string | null,
      areaEn: r.area_en as string | null,
      assignee: r.assignee_id ? { id: r.assignee_id as number, name: r.assignee_name as string } : null,
      submittedAt: submitted.toISOString(),
      waitingHours: Math.floor(waitingHours),
      // The country's review deadline (SPEC §4.2 B3; 48 h by default).
      overdue: waitingHours >= (r.review_deadline_hours as number),
      contactDetails: Object.keys(spans).length > 0,
      resubmitted: Boolean(r.resubmitted),
    } satisfies QueueItem;
  });
  return { queue, status, items, total: Number(total?.n ?? 0), page, pageSize: PAGE_SIZE };
}

/** Pending counts for the back-office navigation and home. */
export async function queueCounts(db: Db, actor: Actor): Promise<{ mine: number; all: number; unassigned: number | null }> {
  const count = async (q: Knex.QueryBuilder) => Number((await q.count({ n: "*" }).first())?.n ?? 0);
  const pending = () => whereListingInScope(listingsWithProperty(db).where("l.status", "pending"), actor);
  return {
    mine: await count(pending().where("l.assigned_supervisor_id", actor.id)),
    all: await count(pending()),
    unassigned: actor.role === "super_admin" ? await count(pending().whereNull("l.assigned_supervisor_id")) : null,
  };
}

// ── Review screen ───────────────────────────────────────────────────────────

export interface HistoryEntry {
  at: string;
  actor: string | null;
  kind: "status" | "assignment" | "returned_fields" | "contact_details";
  from?: string | null;
  to?: string | null;
  reason?: string | null;
  fields?: string[];
  note?: string | null;
  assigneeFrom?: string | null;
  assigneeTo?: string | null;
  action?: string;
}

/** Why the actor can't decide on this listing (null = they can). */
export type BlockedReason = "own_listing" | "not_assignee" | "not_pending" | null;

export interface ReviewView {
  listing: DraftView;
  status: ListingStatus;
  statusReason: string | null;
  returnedFields: ReturnField[];
  currency: string;
  currencyDecimals: number;
  submitter: { id: number; name: string; role: Role; company: string | null };
  assignee: { id: number; name: string } | null;
  address: Array<{ key: string; labelAr: string; labelEn: string; visibility: AddressVisibility; value: string }>;
  /** Identifiers with their duplicate / same-building matches and DLS checks (SPEC §2.4; staff only). */
  identifiers: Array<IdentifierReview & { labelAr: string; labelEn: string; partLabels: Record<string, { ar: string; en: string }> }>;
  canVerify: boolean;
  canEdit: boolean;
  contacts: Partial<Record<ContactTextField, ContactSpan[]>>;
  history: HistoryEntry[];
  blocked: BlockedReason;
  /** Super_admin only: supervisors this listing can be reassigned to. */
  assignees: AssignableSupervisor[] | null;
  hasPhone: boolean;
  /** The type was set by the taxonomy migration (SPEC §4.1): an open `type_review` flag; the reviewer corrects or confirms it. */
  needsTypeReview: boolean;
  /** Risk flags (SPEC §31): every open one and the latest decided ones. Staff only. */
  riskFlags: { open: RiskFlagView[]; decided: RiskFlagView[] };
  /** The actor may raise, resolve and dismiss flags (staff in scope, never on their own listing). */
  canFlag: boolean;
  /** The actor may correct the type (the assignee or the super_admin, never on their own listing). */
  canCorrectType: boolean;
  /** The submitter's office licence (agents with a company): in grace or expired, approval needs a confirmation. */
  submitterLicense: (Pick<OrganizationLicense, "organizationId" | "nameAr" | "nameEn"> & LicenseStatus) | null;
}

interface ListingRow {
  id: number;
  /** The listing's property (SPEC §40.1a). */
  property_id: number;
  owner_id: number;
  /** The lister organization (SPEC §3.1), null for a private owner. */
  organization_id: number | null;
  status: ListingStatus;
  status_reason: string | null;
  returned_fields: ReturnField[] | null;
  assigned_supervisor_id: number | null;
  admin_area_id: number | null;
  owner_phone_hash: string | null;
  title_ar: string | null;
  title_en: string | null;
  description_ar: string | null;
  description_en: string | null;
  country_code: string;
}

const ROW_COLUMNS = [
  "l.id",
  "l.property_id",
  "l.owner_id",
  "l.organization_id",
  "l.status",
  "l.status_reason",
  "l.returned_fields",
  "l.assigned_supervisor_id",
  "p.admin_area_id",
  "l.owner_phone_hash",
  "l.title_ar",
  "l.title_en",
  "l.description_ar",
  "l.description_en",
  "p.country_code",
];

/** The listing if the actor may see it in the back office; otherwise not found (scope, CLAUDE.md rule 10). */
async function scopedRow(db: Db, actor: Actor, id: number, lock = false): Promise<ListingRow> {
  if (!isStaff(actor.role)) throw new ModerationError("not_found");
  const q = whereListingInScope(listingsWithProperty(db).where("l.id", id), actor).first(...ROW_COLUMNS);
  if (lock) q.forUpdate();
  const row = (await q) as ListingRow | undefined;
  if (!row) throw new ModerationError("not_found");
  row.country_code = row.country_code.trim();
  return row;
}

function blockedFor(actor: Actor, row: ListingRow): BlockedReason {
  if (isOwnListing(actor, { ownerId: row.owner_id })) return "own_listing";
  if (row.status !== "pending") return "not_pending";
  if (actor.role !== "super_admin" && row.assigned_supervisor_id !== actor.id) return "not_assignee";
  return null;
}

const AUDIT_IN_HISTORY = [
  "listing_assigned",
  "listing_reassigned",
  "listing_supervisor_chosen",
  "listing_supervisor_changed_by_lister",
  "listing_returned",
  "listing_rejected",
  "listing_approved",
  "contact_details_detected",
];

/**
 * Everything the reviewer needs (SPEC §9): all fields, photos, the true pin, all address fields
 * (with their visibility) and identifiers, contact details found in the text, and the listing's
 * full history (statuses with reasons, requested fields and reviewer notes, supervisor changes),
 * so a new supervisor sees what happened before.
 */
export async function getReview(db: Knex, actor: Actor, id: number): Promise<ReviewView> {
  const row = await scopedRow(db, actor, id);
  const listing = await listingViewById(db, id);
  if (!listing) throw new ModerationError("not_found");

  const [owner, assignee, country, fields, statusRows, auditRows] = await Promise.all([
    db("users as u").where("u.id", row.owner_id).first("u.id", "u.name", "u.role"),
    row.assigned_supervisor_id ? db("users").where({ id: row.assigned_supervisor_id }).first("id", "name") : null,
    db("countries").where({ code: row.country_code }).first("currency", "currency_decimals"),
    getCountryAddressFields(db, row.country_code),
    db("status_history as h")
      .leftJoin("users as u", "u.id", "h.actor_user_id")
      .where({ "h.entity_type": "listing", "h.entity_id": id })
      .orderBy("h.created_at")
      .orderBy("h.id")
      .select("h.from_status", "h.to_status", "h.reason", "h.created_at", "u.name as actor"),
    db("audit_log as l")
      .leftJoin("users as u", "u.id", "l.actor_user_id")
      .where({ "l.entity_type": "listing", "l.entity_id": id })
      .whereIn("l.action", AUDIT_IN_HISTORY)
      .orderBy("l.created_at")
      .orderBy("l.id")
      .select("l.action", "l.before", "l.after", "l.reason", "l.created_at", "u.name as actor"),
  ]);

  const organization = row.organization_id !== null ? ((await organizationCards(db, [row.organization_id])).get(row.organization_id) ?? null) : null;

  // Supervisor names for assignment entries.
  const ids = new Set<number>();
  for (const a of auditRows as Array<{ before: Record<string, unknown> | null; after: Record<string, unknown> | null }>) {
    for (const v of [a.before?.assigned_supervisor_id, a.after?.assigned_supervisor_id]) if (typeof v === "number") ids.add(v);
  }
  const names = new Map<number, string>(
    ids.size ? ((await db("users").whereIn("id", [...ids]).select("id", "name")) as Array<{ id: number; name: string }>).map((u) => [u.id, u.name]) : [],
  );
  const nameOf = (v: unknown) => (typeof v === "number" ? (names.get(v) ?? null) : null);

  const history: HistoryEntry[] = [
    ...(statusRows as Array<{ from_status: string | null; to_status: string; reason: string | null; created_at: Date; actor: string | null }>).map((h) => ({
      at: h.created_at.toISOString(),
      actor: h.actor,
      kind: "status" as const,
      from: h.from_status,
      to: h.to_status,
      reason: h.reason,
    })),
    ...(auditRows as Array<{ action: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; reason: string | null; created_at: Date; actor: string | null }>)
      .filter((a) => a.action !== "listing_approved" && a.action !== "listing_rejected")
      .map((a): HistoryEntry => {
        const at = a.created_at.toISOString();
        if (a.action === "listing_returned") {
          return { at, actor: a.actor, kind: "returned_fields", fields: (a.after?.fields as string[]) ?? [], note: (a.after?.note as string | null) ?? null };
        }
        if (a.action === "contact_details_detected") return { at, actor: a.actor, kind: "contact_details", fields: Object.keys(a.after ?? {}) };
        return {
          at,
          actor: a.actor,
          kind: "assignment",
          action: a.action,
          reason: a.reason,
          assigneeFrom: nameOf(a.before?.assigned_supervisor_id),
          assigneeTo: nameOf(a.after?.assigned_supervisor_id),
        };
      }),
    // Notes added with a rejection or an approval.
    ...(auditRows as Array<{ action: string; after: Record<string, unknown> | null; created_at: Date; actor: string | null }>)
      .filter((a) => (a.action === "listing_approved" || a.action === "listing_rejected") && a.after?.note)
      .map((a): HistoryEntry => ({ at: a.created_at.toISOString(), actor: a.actor, kind: "returned_fields", fields: [], note: a.after!.note as string })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const address = fields
    .filter((f) => (f.kind === "text" || f.kind === "number") && listing.address[f.field_key])
    .map((f) => ({ key: f.field_key, labelAr: f.label_ar, labelEn: f.label_en, visibility: f.visibility, value: listing.address[f.field_key]! }));
  const label = new Map(fields.map((f) => [f.field_key, f]));
  const riskFlags = await listingFlags(db, id);

  return {
    listing,
    status: row.status,
    statusReason: row.status_reason,
    returnedFields: row.returned_fields ?? [],
    currency: String(country?.currency ?? "").trim(),
    currencyDecimals: country?.currency_decimals ?? 0,
    submitter: { id: owner.id, name: owner.name, role: owner.role, company: organization ? (organization.nameAr ?? organization.nameEn) : null },
    assignee: assignee ? { id: assignee.id, name: assignee.name } : null,
    address,
    identifiers: await Promise.all(
      (await identifierReview(db, actor, id)).map(async (i) => {
        const scheme = await getIdentifierScheme(db, i.scheme);
        return {
          ...i,
          labelAr: label.get(i.scheme)?.label_ar ?? i.scheme,
          labelEn: label.get(i.scheme)?.label_en ?? i.scheme,
          partLabels: Object.fromEntries((scheme?.parts ?? []).map((p) => [p.key, { ar: p.label_ar, en: p.label_en }])),
        };
      }),
    ),
    // Verify (DLS check) and edit: the assignee or the super_admin, never on their own listing (SPEC §9, 7d).
    canVerify: staffBlock(actor, row) === null,
    canEdit: staffBlock(actor, row, STAFF_EDIT_STATUSES) === null,
    contacts: contactSpans(row),
    history,
    blocked: blockedFor(actor, row),
    assignees: actor.role === "super_admin" ? await listAssignable(db, { adminAreaId: row.admin_area_id, ownerId: row.owner_id, id: row.id }, { ignoreCap: true }) : null,
    hasPhone: row.owner_phone_hash !== null,
    needsTypeReview: riskFlags.open.some((f) => f.type === "type_review"),
    riskFlags,
    canFlag: !isOwnListing(actor, { ownerId: row.owner_id }),
    canCorrectType: typeCorrectable(actor, row),
    submitterLicense: await submitterLicense(db, row.organization_id),
  };
}

async function submitterLicense(db: Db, organizationId: number | null): Promise<ReviewView["submitterLicense"]> {
  if (organizationId === null) return null;
  const l = await organizationLicense(db, organizationId);
  return l ? { organizationId: l.organizationId, nameAr: l.nameAr, nameEn: l.nameEn, ...l.status } : null;
}

// ── Decisions ───────────────────────────────────────────────────────────────

export interface DecisionContext {
  ipHash?: string | null;
}

const clean = (v: string | null | undefined) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Locks the listing and checks the actor may decide on it now. */
async function decidable(trx: Knex.Transaction, actor: Actor, id: number): Promise<ListingRow> {
  const row = await scopedRow(trx, actor, id, true);
  const blocked = blockedFor(actor, row);
  if (blocked) throw new ModerationError(blocked);
  return row;
}

const titles = (row: ListingRow) => ({ listingId: row.id, titleAr: row.title_ar, titleEn: row.title_en });

/** What an approval must confirm, from the listing's open risk flags and its text (SPEC §4.2, §8.1, §31.3). */
async function approvalNeeds(trx: Knex.Transaction, row: ListingRow) {
  const open = await openFlagsOf(trx, row.id);
  return {
    location: open.some((f) => f.type === "location_review"),
    license: open.some((f) => f.type === "licence_grace"),
    // A match is never confirmed away: it blocks approval until staff decide it (SPEC §40.1a).
    match: open.some((f) => f.type === DUPLICATE_MATCH_FLAG),
    danger: open.filter((f) => f.level === "danger" && f.type !== DUPLICATE_MATCH_FLAG),
    contacts: Object.keys(contactSpans(row)).length > 0,
    open,
  };
}

/**
 * Approve → `published` (SPEC §4.2). The risk flags are re-checked first (SPEC §31). An open `location_review` flag
 * needs `confirmLocation`, an open `licence_grace` flag `confirmLicenseRenewal`, any open **danger** flag
 * `confirmDanger` with a note (`dangerNote`, audited); those flags are then resolved by the approver ("location
 * checked", "renewal checked", the note). Contact details in the text need `confirmContactDetails` — they stay
 * masked in public output (§8.1) — otherwise the reviewer returns it for changes. Other flags never block a
 * single approval, and no flag changes the status by itself.
 */
export async function approveListing(
  db: Knex,
  actor: Actor,
  id: number,
  input: {
    confirmLocation?: boolean;
    confirmContactDetails?: boolean;
    confirmLicenseRenewal?: boolean;
    confirmDanger?: boolean;
    dangerNote?: string | null;
    note?: string | null;
    bulk?: boolean;
  },
  ctx: DecisionContext = {},
): Promise<void> {
  await db.transaction(async (trx) => {
    const row = await decidable(trx, actor, id);
    await refreshListingRisk(trx, id);
    // The match check runs at approval too (SPEC §40.1a); an open match refuses it.
    await runMatchCheck(trx, id, { trigger: "approval" });
    const needs = await approvalNeeds(trx, row);
    if (needs.match) throw new ModerationError("duplicate_match");
    if (needs.location && !input.confirmLocation) throw new ModerationError("confirm_location");
    if (needs.contacts && !input.confirmContactDetails) throw new ModerationError("confirm_contact_details");
    if (needs.license && !input.confirmLicenseRenewal) throw new ModerationError("confirm_license");
    const dangerNote = clean(input.dangerNote);
    if (needs.danger.length && !input.confirmDanger) throw new ModerationError("confirm_danger");
    if (needs.danger.length && !dangerNote) throw new ModerationError("danger_note_required");
    // The agent's licence state, recorded with the confirmation as before (SPEC §3).
    const license = needs.license ? await submitterLicense(trx, row.organization_id) : null;
    await applyReviewDecision(trx, id, { kind: "publish" }, actor.id);
    await resolveOpenFlags(
      trx,
      id,
      [
        ...(needs.location ? [{ type: "location_review" as const, reason: LOCATION_CHECKED }] : []),
        ...(needs.license ? [{ type: "licence_grace" as const, reason: RENEWAL_CHECKED }] : []),
        ...needs.danger.map((f) => ({ type: f.type, reason: dangerNote! })),
      ],
      actor.id,
      ctx,
    );
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "listing_approved",
      entityType: "listing",
      entityId: id,
      before: { status: "pending" },
      after: {
        status: "published",
        ...(needs.location ? { location_confirmed: true } : {}),
        ...(needs.contacts ? { contact_details_confirmed: true } : {}),
        ...(needs.license ? { license_renewal_confirmed: true, ...(license ? { license_state: license.state } : {}) } : {}),
        ...(needs.danger.length ? { danger_confirmed: needs.danger.map((f) => f.type), danger_note: dangerNote } : {}),
        ...(clean(input.note) ? { note: clean(input.note) } : {}),
        ...(input.bulk ? { bulk: true } : {}),
      },
      ipHash: ctx.ipHash ?? null,
    });
    await notify(trx, row.owner_id, "listing_published", { type: "listing", id }, titles(row));
  });
}

/** The assignee or the super_admin, on a listing with AQAR, never their own (`staffAccess.ts`). */
function typeCorrectable(actor: Actor, row: ListingRow): boolean {
  return staffBlock(actor, row) === null;
}

/**
 * Corrects or confirms a listing's property type and land zoning (SPEC §4.1): listings migrated to the taxonomy
 * (`commercial` → `shop`, land without zoning) are flagged; the assignee or the super_admin sets the right type.
 * Fields the new type does not have are cleared; the listing and rent types must suit it. Audited; resolves the `type_review` flag.
 */
export async function correctListingType(
  db: Knex,
  actor: Actor,
  id: number,
  input: { propertyType: PropertyType; landZoning: LandZoning | null },
  ctx: DecisionContext = {},
): Promise<void> {
  await db.transaction(async (trx) => {
    const row = await scopedRow(trx, actor, id, true);
    if (isOwnListing(actor, { ownerId: row.owner_id })) throw new ModerationError("own_listing");
    if (!typeCorrectable(actor, row)) throw new ModerationError("not_assignee");
    const current = (await listingsWithProperty(trx).where("l.id", id).first("p.property_type", "p.land_zoning", "l.listing_type", "l.rent_period", "p.furnished")) as {
      property_type: PropertyType;
      land_zoning: LandZoning | null;
      listing_type: ListingType;
      rent_period: RentPeriod | null;
      furnished: Furnished | null;
    };
    const cfg = typeConfig(input.propertyType);
    if (!cfg.listingTypes.includes(current.listing_type)) throw new ModerationError("type_conflict");
    if (current.rent_period && !allowedRentPeriods(input.propertyType, current.furnished).includes(current.rent_period)) throw new ModerationError("type_conflict");
    const zoning = input.propertyType === "land" ? input.landZoning : null;
    await setListingType(trx, id, current.property_type, { propertyType: input.propertyType, landZoning: zoning });
    // The type-review flag is resolved by the correction; the new type may change the other checks (SPEC §31).
    await resolveOpenFlags(trx, id, [{ type: "type_review", reason: TYPE_CORRECTED }], actor.id, ctx);
    await refreshListingRisk(trx, id);
    // A type change re-runs the match check (SPEC §40.1a).
    await runMatchCheck(trx, id, { trigger: "staff_edit" });
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "listing_type_corrected",
      entityType: "listing",
      entityId: id,
      before: { property_type: current.property_type, land_zoning: current.land_zoning },
      after: { property_type: input.propertyType, land_zoning: zoning },
      ipHash: ctx.ipHash ?? null,
    });
  });
}

/** Reject → `rejected` with a reason (SPEC §4.2): final; the lister may submit a new listing. */
export async function rejectListing(db: Knex, actor: Actor, id: number, input: { reason: string; note?: string | null }, ctx: DecisionContext = {}): Promise<void> {
  const reason = clean(input.reason);
  if (!reason) throw new ModerationError("reason_required");
  await db.transaction(async (trx) => {
    const row = await decidable(trx, actor, id);
    await applyReviewDecision(trx, id, { kind: "reject", reason }, actor.id);
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "listing_rejected",
      entityType: "listing",
      entityId: id,
      before: { status: "pending" },
      after: { status: "rejected", ...(clean(input.note) ? { note: clean(input.note) } : {}) },
      reason,
      ipHash: ctx.ipHash ?? null,
    });
    await notify(trx, row.owner_id, "listing_rejected", { type: "listing", id }, { ...titles(row), reason });
  });
}

/**
 * Return for changes → `returned` with a reason and the fields to change (SPEC §4.2). The fields'
 * fingerprints are stored so the resubmit can check they changed; `note` is for the next reviewer
 * (staff only, kept in the audit log).
 */
export async function returnListing(
  db: Knex,
  actor: Actor,
  id: number,
  input: { reason: string; fields: ReturnField[]; note?: string | null },
  ctx: DecisionContext = {},
): Promise<void> {
  const reason = clean(input.reason);
  if (!reason) throw new ModerationError("reason_required");
  const fields = RETURN_FIELD_KEYS.filter((f) => input.fields.includes(f));
  if (!fields.length) throw new ModerationError("fields_required");
  await db.transaction(async (trx) => {
    const row = await decidable(trx, actor, id);
    const view = await listingViewById(trx, id);
    if (!view) throw new ModerationError("not_found");
    const all = fieldFingerprints(view, row.owner_phone_hash);
    const snapshot = Object.fromEntries(fields.map((f) => [f, all[f]]));
    await applyReviewDecision(trx, id, { kind: "return", reason, fields, snapshot }, actor.id);
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "listing_returned",
      entityType: "listing",
      entityId: id,
      before: { status: "pending" },
      after: { status: "returned", fields, ...(clean(input.note) ? { note: clean(input.note) } : {}) },
      reason,
      ipHash: ctx.ipHash ?? null,
    });
    await notify(trx, row.owner_id, "listing_returned", { type: "listing", id }, { ...titles(row), reason, fields });
  });
}

/**
 * The lister's real phone (SPEC §8): the super_admin, or a supervisor whose scope contains the
 * listing; every view is audited. Returned to the caller only (`private, no-store`), never logged.
 */
export async function viewListerPhone(db: Knex, actor: Actor, id: number, secrets: () => Secrets, ctx: DecisionContext = {}): Promise<string | null> {
  return db.transaction(async (trx) => {
    await scopedRow(trx, actor, id);
    const row = await listingsWithProperty(trx).where("l.id", id).first("l.owner_phone_encrypted");
    if (!row?.owner_phone_encrypted) return null;
    await recordAudit(trx, { actorUserId: actor.id, action: "listing_contact_viewed", entityType: "listing", entityId: id, ipHash: ctx.ipHash ?? null });
    return decrypt(row.owner_phone_encrypted, secrets().encryptionKey);
  });
}

// ── Bulk approve (SPEC §9, milestone 7d) ───────────────────────────────────

export const BULK_APPROVE_MAX = 50;

export type BulkSkipReason = "not_found" | "own_listing" | "not_assignee" | "not_pending" | "contact_details" | "needs_dls_numbers" | RiskFlagType;

/**
 * Approves several pending listings, each in its own transaction through `approveListing` (status history,
 * audit with `bulk: true`, notification). A listing is skipped with the reason, to be approved on its own review
 * screen, when it has an open `warning` or `danger` risk flag (re-checked first; `info` never blocks, SPEC §31.3),
 * contact details in its text, or missing DLS numbers. Bulk approve has no feature flag yet (7f-flags).
 */
export async function bulkApprove(
  db: Knex,
  actor: Actor,
  ids: number[],
  ctx: DecisionContext = {},
): Promise<{ approved: number[]; skipped: Array<{ id: number; reason: BulkSkipReason }> }> {
  if (!isStaff(actor.role)) throw new ModerationError("forbidden");
  const approved: number[] = [];
  const skipped: Array<{ id: number; reason: BulkSkipReason }> = [];
  for (const id of [...new Set(ids)].slice(0, BULK_APPROVE_MAX)) {
    const row = (await whereListingInScope(listingsWithProperty(db).where("l.id", id), actor).first(...ROW_COLUMNS, db.raw(`${NEEDS_DLS_NUMBERS_SQL} AS needs_dls_numbers`))) as
      | (ListingRow & { needs_dls_numbers: boolean })
      | undefined;
    if (!row) {
      skipped.push({ id, reason: "not_found" });
      continue;
    }
    const blocked = blockedFor(actor, row);
    if (blocked) {
      skipped.push({ id, reason: blocked });
      continue;
    }
    await db.transaction(async (trx) => {
      await refreshListingRisk(trx, id);
      // Bulk approve runs the match check too and skips a match (a blocking `danger` flag, SPEC §40.1a).
      await runMatchCheck(trx, id, { trigger: "approval" });
    });
    const flag = (await openFlagsOf(db, id)).find((f) => blocksBulkApprove(f.level));
    const reason: BulkSkipReason | null = flag ? flag.type : Object.keys(contactSpans(row)).length > 0 ? "contact_details" : row.needs_dls_numbers ? "needs_dls_numbers" : null;
    if (reason) {
      skipped.push({ id, reason });
      continue;
    }
    try {
      await approveListing(db, actor, id, { bulk: true }, ctx);
      approved.push(id);
    } catch (error) {
      // Changed meanwhile (decided by someone else, a flag raised since): reported, not fatal for the others.
      if (error instanceof ModerationError) skipped.push({ id, reason: BULK_ERROR_REASON[error.code] ?? "not_found" });
      else throw error;
    }
  }
  return { approved, skipped };
}

const BULK_ERROR_REASON: Partial<Record<ModerationErrorCode, BulkSkipReason>> = {
  not_pending: "not_pending",
  confirm_location: "location_review",
  confirm_license: "licence_grace",
  confirm_contact_details: "contact_details",
  confirm_danger: "price_below_admin_value",
  duplicate_match: "duplicate_match",
};

// ── Risk flags (SPEC §31, milestone 7e-risk) ────────────────────────────────

/** The listing for a flag action: in the actor's scope (else not found), never their own listing. */
async function flaggable(trx: Knex.Transaction, actor: Actor, id: number): Promise<ListingRow> {
  const row = await scopedRow(trx, actor, id, true);
  if (isOwnListing(actor, { ownerId: row.owner_id })) throw new ModerationError("own_listing");
  return row;
}

const flagError = (error: unknown): never => {
  if (error instanceof RiskFlagError) {
    const codes: Record<RiskFlagError["code"], ModerationErrorCode> = { not_found: "not_found", already_open: "flag_open", not_open: "flag_not_open", needs_match_decision: "needs_match_decision" };
    throw new ModerationError(codes[error.code]);
  }
  throw error;
};

/**
 * Raises a staff flag on a listing (SPEC §31.1): the supervisor whose scope contains it or the super_admin, with a
 * reason; never on their own listing. Staff only: the lister is not told.
 */
export async function raiseListingFlag(db: Knex, actor: Actor, id: number, input: { level: RiskFlagLevel; reason: string }, ctx: DecisionContext = {}): Promise<number> {
  const reason = clean(input.reason);
  if (!reason) throw new ModerationError("reason_required");
  return db.transaction(async (trx) => {
    const row = await flaggable(trx, actor, id);
    return raiseStaffFlag(trx, { listingId: id, propertyId: row.property_id, actorId: actor.id, level: input.level, reason }, ctx).catch(flagError);
  });
}

/** Resolves or dismisses one of the listing's open flags, with a reason (SPEC §31.1); same people as raising. */
export async function decideListingFlag(
  db: Knex,
  actor: Actor,
  id: number,
  input: { flagId: number; decision: "resolved" | "dismissed"; reason: string },
  ctx: DecisionContext = {},
): Promise<void> {
  const reason = clean(input.reason);
  if (!reason) throw new ModerationError("reason_required");
  await db.transaction(async (trx) => {
    await flaggable(trx, actor, id);
    await decideFlag(trx, { listingId: id, flagId: input.flagId, actorId: actor.id, decision: input.decision, reason }, ctx).catch(flagError);
  });
}

/** The listing's flags for the back-office API (scope checked). */
export async function getListingFlags(db: Knex, actor: Actor, id: number): Promise<{ open: RiskFlagView[]; decided: RiskFlagView[] }> {
  await scopedRow(db, actor, id);
  return listingFlags(db, id);
}
