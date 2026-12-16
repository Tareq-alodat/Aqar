import type { Knex } from "knex";
import { OPEN_LISTING_STATUSES, type ListingStatus } from "../../../../app/kernel/shared";
import { DomainEventRejected, recordAudit, type DomainEvents } from "../../../kernel";
import { listingsWithProperty, setListingAssignee } from "../../listings";
import { canBeAssigned, findAssignee, isAreaInScope, type Actor } from "../../../kernel";

/**
 * Listing assignment (SPEC §4.2): every submitted listing goes to the
 * supervisor whose scope contains its area (`scopeService.findAssignee`), or
 * to the super_admin's queue (`assigned_supervisor_id = null`). The
 * super_admin can reassign with a reason. Every change is audited.
 */

type Db = Knex | Knex.Transaction;

export class AssignmentError extends Error {
  constructor(readonly code: "forbidden" | "not_found" | "not_assignable" | "invalid_assignee" | "reason_required" | "supervisor_unavailable" | "supervisor_change_used") {
    super(code);
  }
}

/** Reason codes for automatic moves (stored in `audit_log.reason`). */
export const AUTO_REASONS = {
  submitted: "submitted",
  resubmitted: "resubmitted",
  listerChoice: "lister_choice",
  supervisorDeactivated: "supervisor_deactivated",
  scopeChanged: "scope_changed",
  leave: "leave",
  overdue: "overdue",
} as const;

const isOpen = (s: ListingStatus) => (OPEN_LISTING_STATUSES as readonly string[]).includes(s);

export interface ListingRow {
  id: number;
  owner_id: number;
  admin_area_id: number | null;
  status: ListingStatus;
  assigned_supervisor_id: number | null;
}

/** Sets a listing's supervisor (null = the super_admin's queue) and audits it; false when unchanged. */
export async function setAssignee(
  db: Db,
  row: ListingRow,
  to: number | null,
  audit: {
    actorUserId: number | null;
    action: "listing_assigned" | "listing_reassigned" | "listing_supervisor_chosen" | "listing_supervisor_changed_by_lister";
    reason: string;
    ipHash?: string | null;
    /** The lister used their one change of supervisor on a resubmit (recorded on the listing). */
    changedByLister?: boolean;
  },
): Promise<boolean> {
  if (row.assigned_supervisor_id === to) return false;
  await setListingAssignee(db, row.id, to, { changedByLister: audit.changedByLister });
  await recordAudit(db, {
    actorUserId: audit.actorUserId,
    action: audit.action,
    entityType: "listing",
    entityId: row.id,
    before: { assigned_supervisor_id: row.assigned_supervisor_id },
    after: { assigned_supervisor_id: to },
    reason: audit.reason,
    ipHash: audit.ipHash ?? null,
  });
  return true;
}

/** A listing's assignment facts, on `listingsWithProperty` (the area from the property, the rest from the listing, SPEC §40.1a). */
export const LISTING_COLUMNS = ["l.id", "l.owner_id", "p.admin_area_id", "l.status", "l.assigned_supervisor_id"];

/**
 * Called by `submitDraft` inside its transaction, after the listing became `pending` (SPEC §4.2).
 * - `chosen`: the supervisor the lister picked; refused unless they can take it now (`canBeAssigned`).
 *   On a resubmit a different supervisor than the current one is a change, allowed once per listing.
 * - Nothing chosen: a resubmitted listing stays with its supervisor while they can still take it;
 *   otherwise (and for a first submission) automatic assignment.
 * Returns the assignee (null = the super_admin's queue).
 */
export async function assignOnSubmit(
  trx: Knex.Transaction,
  listingId: number,
  opts: { listerId?: number; chosen?: number | null; resubmit?: boolean } = {},
): Promise<number | null> {
  const row = (await listingsWithProperty(trx).where("l.id", listingId).forUpdate().first(...LISTING_COLUMNS, "l.supervisor_changed_by_lister")) as ListingRow & {
    supervisor_changed_by_lister: boolean;
  };
  const listing = { adminAreaId: row.admin_area_id, ownerId: row.owner_id, id: row.id };
  const actorUserId = opts.listerId ?? null;

  if (opts.chosen != null && opts.chosen !== row.assigned_supervisor_id) {
    const change = Boolean(opts.resubmit && row.assigned_supervisor_id !== null);
    if (change && row.supervisor_changed_by_lister) throw new AssignmentError("supervisor_change_used");
    if (!(await canBeAssigned(trx, opts.chosen, listing))) throw new AssignmentError("supervisor_unavailable");
    await setAssignee(trx, row, opts.chosen, {
      actorUserId,
      action: change ? "listing_supervisor_changed_by_lister" : "listing_supervisor_chosen",
      reason: AUTO_REASONS.listerChoice,
      changedByLister: change,
    });
    return opts.chosen;
  }

  if (opts.resubmit && row.assigned_supervisor_id !== null && (await canBeAssigned(trx, row.assigned_supervisor_id, listing))) {
    return row.assigned_supervisor_id;
  }
  const to = await findAssignee(trx, listing);
  await setAssignee(trx, row, to, {
    actorUserId: null,
    action: "listing_assigned",
    reason: opts.resubmit ? AUTO_REASONS.resubmitted : AUTO_REASONS.submitted,
  });
  return to;
}

/**
 * The handler of `listing.submitted` (kernel `events.ts`, registered in the composition root): assigns the listing
 * in the submitter's transaction. A refused choice of supervisor is reported as `DomainEventRejected` with the
 * same code, which `submitDraft` maps to its own error, so the whole submit rolls back.
 */
export async function onListingSubmitted(trx: Knex.Transaction, event: DomainEvents["listing.submitted"]): Promise<void> {
  try {
    await assignOnSubmit(trx, event.listingId, { listerId: event.listerId, chosen: event.chosenSupervisorId, resubmit: event.resubmit });
  } catch (error) {
    if (error instanceof AssignmentError && (error.code === "supervisor_unavailable" || error.code === "supervisor_change_used")) throw new DomainEventRejected(error.code);
    throw error;
  }
}

/**
 * Super_admin reassignment (SPEC §4.2): to a supervisor whose scope contains
 * the listing (never its owner), or `null` for the super_admin's queue.
 * `reason` is required (validated by the caller's schema; checked again here).
 */
export async function reassignListing(
  db: Knex,
  actor: Actor,
  listingId: number,
  input: { supervisorId: number | null; reason: string; ipHash?: string | null },
): Promise<{ assignedSupervisorId: number | null; changed: boolean }> {
  if (actor.role !== "super_admin") throw new AssignmentError("forbidden");
  const reason = input.reason.trim();
  if (!reason) throw new AssignmentError("reason_required");
  return db.transaction(async (trx) => {
    const row = (await listingsWithProperty(trx).where("l.id", listingId).forUpdate().first(...LISTING_COLUMNS)) as ListingRow | undefined;
    if (!row) throw new AssignmentError("not_found");
    // Assigning is not reviewing: the super_admin may route their own listing to a supervisor
    // (nobody else could), while `canBeAssigned` never lets the owner review it.
    if (!isOpen(row.status)) throw new AssignmentError("not_assignable");
    if (input.supervisorId !== null && !(await canBeAssigned(trx, input.supervisorId, { adminAreaId: row.admin_area_id, ownerId: row.owner_id, id: row.id }, { ignoreCap: true }))) {
      throw new AssignmentError("invalid_assignee");
    }
    const changed = await setAssignee(trx, row, input.supervisorId, {
      actorUserId: actor.id,
      action: "listing_reassigned",
      reason,
      ipHash: input.ipHash ?? null,
    });
    return { assignedSupervisorId: input.supervisorId, changed };
  });
}

/**
 * Moves a supervisor's open listings to the next match (excluding them), e.g.
 * when they are deactivated. Returns how many listings moved.
 */
export async function reassignOpenListingsOf(
  trx: Knex.Transaction,
  supervisorId: number,
  audit: { actorUserId: number; reason: string; ipHash?: string | null; onlyOutOfScope?: boolean },
): Promise<number> {
  const rows = (await listingsWithProperty(trx)
    .where("l.assigned_supervisor_id", supervisorId)
    .whereIn("l.status", [...OPEN_LISTING_STATUSES])
    .orderBy("l.id")
    .forUpdate()
    .select(...LISTING_COLUMNS)) as ListingRow[];
  let moved = 0;
  for (const row of rows) {
    if (audit.onlyOutOfScope && (await isAreaInScope(trx, supervisorId, row.admin_area_id))) continue;
    const to = await findAssignee(trx, { adminAreaId: row.admin_area_id, ownerId: row.owner_id, id: row.id }, [supervisorId]);
    if (await setAssignee(trx, row, to, { actorUserId: audit.actorUserId, action: "listing_reassigned", reason: audit.reason, ipHash: audit.ipHash ?? null })) moved++;
  }
  return moved;
}

/** Open listings in the super_admin's queue that a supervisor's (new) scope now covers get assigned. */
export async function assignQueuedInScopeOf(
  trx: Knex.Transaction,
  supervisorId: number,
  audit: { actorUserId: number; reason: string; ipHash?: string | null },
): Promise<number> {
  const rows = (await listingsWithProperty(trx)
    .whereNull("l.assigned_supervisor_id")
    .whereNotNull("p.admin_area_id")
    .whereIn("l.status", [...OPEN_LISTING_STATUSES])
    .orderBy("l.id")
    .forUpdate()
    .select(...LISTING_COLUMNS)) as ListingRow[];
  let moved = 0;
  for (const row of rows) {
    if (!(await isAreaInScope(trx, supervisorId, row.admin_area_id))) continue;
    const to = await findAssignee(trx, { adminAreaId: row.admin_area_id, ownerId: row.owner_id, id: row.id });
    if (to !== null && (await setAssignee(trx, row, to, { actorUserId: audit.actorUserId, action: "listing_assigned", reason: audit.reason, ipHash: audit.ipHash ?? null }))) moved++;
  }
  return moved;
}

/** Open listings assigned to a supervisor (workload; shown before deactivating). */
export async function openListingCount(db: Db, supervisorId: number): Promise<number> {
  const r = await listingsWithProperty(db).where("l.assigned_supervisor_id", supervisorId).whereIn("l.status", [...OPEN_LISTING_STATUSES]).count({ n: "*" }).first();
  return Number(r?.n ?? 0);
}
