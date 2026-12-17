import type { Knex } from "knex";
import { OPEN_LISTING_STATUSES } from "../../../../app/kernel/shared";
import { AUTO_REASONS, LISTING_COLUMNS, setAssignee, type ListingRow } from "./assignmentService";
import { recordAudit } from "../../../kernel";
import { listingsWithProperty, markOverdueReassigned, markReviewReminded, refreshPendingListingRisk } from "../../listings";
import { runLicenseReminders } from "../../organizations";
import { notify } from "../../../kernel";
import { canBeAssigned, findAssignee, isAreaInScope, LEAVE_TIME_ZONE, supervisorAvailability, type Actor, type Availability } from "../../../kernel";

/**
 * Supervisor availability (SPEC §4.2 B, §26): leave with a backup supervisor, the workload cap,
 * and the overdue-review job. Availability itself (who can take a listing) is decided in
 * `scopeService` (`canBeAssigned`, `findAssignee`, `listAssignable`); this module records leave
 * and the cap, moves listings when a leave starts, and runs the job.
 */

type Db = Knex | Knex.Transaction;

export class AvailabilityError extends Error {
  constructor(
    readonly code:
      | "forbidden"
      | "not_found"
      | "invalid_dates"
      | "backup_invalid"
      | "backup_not_covering"
      | "leave_overlap"
      | "already_in_state",
  ) {
    super(code);
  }
}

export interface Context {
  ipHash?: string | null;
}

const TODAY = `(now() AT TIME ZONE '${LEAVE_TIME_ZONE}')::date`;

/** Who may manage a supervisor's leave: the supervisor themselves or the super_admin. */
function assertLeaveManager(actor: Actor, supervisorId: number) {
  if (actor.role === "super_admin") return;
  if (actor.role === "supervisor" && actor.id === supervisorId) return;
  throw new AvailabilityError("forbidden");
}

async function activeSupervisor(db: Db, id: number): Promise<boolean> {
  return Boolean(
    await db("supervisor_profiles as sp")
      .join("users as u", "u.id", "sp.user_id")
      .where({ "sp.user_id": id, "sp.is_active": true, "u.status": "active", "u.role": "supervisor" })
      .first("sp.user_id"),
  );
}

/** Whether `backupId`'s scope covers every area of `supervisorId`'s scope (descendants included). */
export async function backupCovers(db: Db, supervisorId: number, backupId: number): Promise<boolean> {
  const areas = (await db("supervisor_scopes").where({ supervisor_id: supervisorId }).pluck("admin_area_id")) as number[];
  for (const area of areas) if (!(await isAreaInScope(db, backupId, area))) return false;
  return true;
}

/** Active supervisors who can back up `supervisorId` (their scope covers theirs): id and name. */
export async function backupCandidates(db: Db, supervisorId: number): Promise<Array<{ id: number; name: string }>> {
  const others = (await db("supervisor_profiles as sp")
    .join("users as u", "u.id", "sp.user_id")
    .where({ "sp.is_active": true, "u.status": "active", "u.role": "supervisor" })
    .whereNot("sp.user_id", supervisorId)
    .orderBy("u.name")
    .select("u.id", "u.name")) as Array<{ id: number; name: string }>;
  const out: Array<{ id: number; name: string }> = [];
  for (const s of others) if (await backupCovers(db, supervisorId, s.id)) out.push(s);
  return out;
}

export interface LeaveView {
  id: number;
  startsOn: string;
  endsOn: string;
  backup: { id: number; name: string };
  createdBy: string | null;
  createdAt: string;
  started: boolean;
  cancelled: boolean;
}

/** A supervisor's leave, latest first (cancelled ones included). */
export async function listLeaves(db: Db, actor: Actor, supervisorId: number): Promise<LeaveView[]> {
  assertLeaveManager(actor, supervisorId);
  const rows = await db("supervisor_leaves as l")
    .join("users as b", "b.id", "l.backup_supervisor_id")
    .leftJoin("users as c", "c.id", "l.created_by")
    .where("l.supervisor_id", supervisorId)
    .orderBy("l.starts_on", "desc")
    .orderBy("l.id", "desc")
    .select(
      "l.id",
      db.raw("to_char(l.starts_on, 'YYYY-MM-DD') AS starts_on"),
      db.raw("to_char(l.ends_on, 'YYYY-MM-DD') AS ends_on"),
      "b.id as backup_id",
      "b.name as backup_name",
      "c.name as created_by",
      "l.created_at",
      "l.listings_moved_at",
      "l.cancelled_at",
    );
  return rows.map((r: Record<string, unknown>) => ({
    id: r.id as number,
    startsOn: r.starts_on as string,
    endsOn: r.ends_on as string,
    backup: { id: r.backup_id as number, name: r.backup_name as string },
    createdBy: (r.created_by as string | null) ?? null,
    createdAt: (r.created_at as Date).toISOString(),
    started: r.listings_moved_at !== null,
    cancelled: r.cancelled_at !== null,
  }));
}

/**
 * Records leave (SPEC §4.2 B1): from today (Jordan time) or later, with a backup supervisor
 * whose scope covers the supervisor's, not overlapping another leave. A leave starting today
 * moves the open listings at once; a later one is started by the job.
 */
export async function recordLeave(
  db: Knex,
  actor: Actor,
  supervisorId: number,
  input: { startsOn: string; endsOn: string; backupId: number },
  ctx: Context = {},
): Promise<{ id: number; moved: number }> {
  assertLeaveManager(actor, supervisorId);
  if (input.endsOn < input.startsOn) throw new AvailabilityError("invalid_dates");
  return db.transaction(async (trx) => {
    // One leave change at a time per supervisor.
    const profile = await trx("supervisor_profiles").where({ user_id: supervisorId }).forUpdate().first("user_id");
    if (!profile) throw new AvailabilityError("not_found");
    const today = (await trx.raw<{ rows: Array<{ d: string }> }>(`SELECT to_char(${TODAY}, 'YYYY-MM-DD') AS d`)).rows[0]!.d;
    if (input.startsOn < today) throw new AvailabilityError("invalid_dates");
    if (input.backupId === supervisorId || !(await activeSupervisor(trx, input.backupId))) throw new AvailabilityError("backup_invalid");
    if (!(await backupCovers(trx, supervisorId, input.backupId))) throw new AvailabilityError("backup_not_covering");
    const overlap = await trx("supervisor_leaves")
      .where({ supervisor_id: supervisorId })
      .whereNull("cancelled_at")
      .where("starts_on", "<=", input.endsOn)
      .where("ends_on", ">=", input.startsOn)
      .first("id");
    if (overlap) throw new AvailabilityError("leave_overlap");

    const [row] = await trx("supervisor_leaves")
      .insert({ supervisor_id: supervisorId, starts_on: input.startsOn, ends_on: input.endsOn, backup_supervisor_id: input.backupId, created_by: actor.id })
      .returning("id");
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "supervisor_leave_recorded",
      entityType: "user",
      entityId: supervisorId,
      after: { leave_id: row.id, starts_on: input.startsOn, ends_on: input.endsOn, backup_supervisor_id: input.backupId },
      ipHash: ctx.ipHash ?? null,
    });
    const moved = input.startsOn <= today ? await startLeave(trx, row.id, actor.id) : 0;
    return { id: row.id as number, moved };
  });
}

/** Cancels a leave (audited). A leave that already started keeps the moved listings where they are. */
export async function cancelLeave(db: Knex, actor: Actor, leaveId: number, ctx: Context = {}): Promise<void> {
  await db.transaction(async (trx) => {
    const leave = await trx("supervisor_leaves").where({ id: leaveId }).forUpdate().first("id", "supervisor_id", "cancelled_at");
    if (!leave) throw new AvailabilityError("not_found");
    assertLeaveManager(actor, leave.supervisor_id);
    if (leave.cancelled_at) throw new AvailabilityError("already_in_state");
    await trx("supervisor_leaves").where({ id: leaveId }).update({ cancelled_at: trx.fn.now(), cancelled_by: actor.id });
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "supervisor_leave_cancelled",
      entityType: "user",
      entityId: leave.supervisor_id,
      after: { leave_id: leaveId },
      ipHash: ctx.ipHash ?? null,
    });
  });
}

/**
 * Starts a leave once: each open listing of the supervisor goes to the backup if they can take
 * it (in scope, available, under their cap), otherwise to normal assignment without the
 * supervisor; audited with reason `leave`. Returns how many listings moved.
 */
async function startLeave(trx: Knex.Transaction, leaveId: number, actorUserId: number | null): Promise<number> {
  const leave = await trx("supervisor_leaves").where({ id: leaveId }).forUpdate().first("supervisor_id", "backup_supervisor_id", "listings_moved_at", "cancelled_at");
  if (!leave || leave.listings_moved_at || leave.cancelled_at) return 0;
  const rows = (await listingsWithProperty(trx)
    .where("l.assigned_supervisor_id", leave.supervisor_id)
    .whereIn("l.status", [...OPEN_LISTING_STATUSES])
    .orderBy("l.id")
    .forUpdate()
    .select(...LISTING_COLUMNS)) as ListingRow[];
  let moved = 0;
  for (const row of rows) {
    const listing = { adminAreaId: row.admin_area_id, ownerId: row.owner_id, id: row.id };
    const to = (await canBeAssigned(trx, leave.backup_supervisor_id, listing))
      ? leave.backup_supervisor_id
      : await findAssignee(trx, listing, [leave.supervisor_id]);
    if (await setAssignee(trx, row, to, { actorUserId, action: "listing_reassigned", reason: AUTO_REASONS.leave })) moved++;
  }
  await trx("supervisor_leaves").where({ id: leaveId }).update({ listings_moved_at: trx.fn.now() });
  return moved;
}

/** The workload cap of one supervisor (SPEC §4.2 B2), set by the super_admin; audited. */
export async function setMaxOpenListings(db: Knex, actor: Actor, supervisorId: number, max: number, ctx: Context = {}): Promise<void> {
  if (actor.role !== "super_admin") throw new AvailabilityError("forbidden");
  await db.transaction(async (trx) => {
    const row = await trx("supervisor_profiles").where({ user_id: supervisorId }).forUpdate().first("max_open_listings");
    if (!row) throw new AvailabilityError("not_found");
    if (row.max_open_listings === max) throw new AvailabilityError("already_in_state");
    await trx("supervisor_profiles").where({ user_id: supervisorId }).update({ max_open_listings: max });
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "supervisor_capacity_changed",
      entityType: "user",
      entityId: supervisorId,
      before: { max_open_listings: row.max_open_listings },
      after: { max_open_listings: max },
      ipHash: ctx.ipHash ?? null,
    });
  });
}

export type SupervisorState = "available" | "on_leave" | "at_capacity" | "inactive";

export interface SupervisorStatus extends Availability {
  state: SupervisorState;
  overdue: number;
}

/** Status for the back office (SPEC §4.2 B4): available / on leave until … / at capacity, with open and overdue counts. */
export async function supervisorStatus(db: Db, supervisorId: number): Promise<SupervisorStatus> {
  const [availability, profile, overdue] = await Promise.all([
    supervisorAvailability(db, supervisorId),
    db("supervisor_profiles as sp").join("users as u", "u.id", "sp.user_id").where("sp.user_id", supervisorId).first("sp.is_active", "u.status"),
    overdueCount(db, supervisorId),
  ]);
  const state: SupervisorState = !profile?.is_active || profile.status !== "active" ? "inactive" : availability.onLeave ? "on_leave" : availability.atCapacity ? "at_capacity" : "available";
  return { ...availability, state, overdue };
}

/** Pending listings assigned to `supervisorId` past the country's review deadline. */
export async function overdueCount(db: Db, supervisorId: number): Promise<number> {
  const r = await listingsWithProperty(db)
    .join("countries as c", "c.code", "p.country_code")
    .where({ "l.assigned_supervisor_id": supervisorId, "l.status": "pending" })
    .whereRaw("l.review_started_at <= now() - make_interval(hours => c.review_deadline_hours)")
    .count({ n: "*" })
    .first();
  return Number(r?.n ?? 0);
}

// ── The job (SPEC §26) ──────────────────────────────────────────────────────

/** Advisory lock key for the availability job (any constant; only this job uses it). */
const JOB_LOCK = 7_202_611;

export interface JobResult {
  /** Another instance held the lock: nothing done. */
  skipped: boolean;
  leavesStarted: number;
  listingsMoved: number;
  reminded: number;
  reassigned: number;
  /** Offices whose agents got a licence reminder this run (milestone 7c). */
  licenseReminders: number;
  /** Pending listings whose risk flags were re-checked (milestone 7e-risk). */
  riskChecked: number;
}

/**
 * Every 15 minutes (SPEC §4.2 B3, §26), in one transaction under an advisory lock, so two
 * instances never both run it; every step is idempotent (marked on the rows it handles):
 * 1. leaves that started (today in Jordan) move their listings, once;
 * 2. pending listings past the deadline (from submission or resubmission): one in-app reminder
 *    to the assignee and to every active super_admin (`review_reminded_at`);
 * 3. past twice the deadline: one automatic reassignment to another available supervisor in
 *    scope, or the super_admin's queue, audited with reason `overdue` (`overdue_reassigned_at`);
 * 4. office licence reminders to the organizations' members (`organizations.license_reminded_on`, milestones 7c, 7h);
 * 5. the risk flags of every pending listing re-checked (SPEC §31.1, milestone 7e-risk).
 */
export async function runAvailabilityJob(db: Knex): Promise<JobResult> {
  return db.transaction(async (trx) => {
    const result: JobResult = { skipped: false, leavesStarted: 0, listingsMoved: 0, reminded: 0, reassigned: 0, licenseReminders: 0, riskChecked: 0 };
    const lock = await trx.raw<{ rows: Array<{ ok: boolean }> }>("SELECT pg_try_advisory_xact_lock(?) AS ok", [JOB_LOCK]);
    if (!lock.rows[0]?.ok) return { ...result, skipped: true };

    // 1. Leaves that started.
    const leaves = (await trx("supervisor_leaves")
      .whereNull("cancelled_at")
      .whereNull("listings_moved_at")
      .whereRaw(`starts_on <= ${TODAY} AND ends_on >= ${TODAY}`)
      .orderBy("id")
      .pluck("id")) as number[];
    for (const id of leaves) {
      result.listingsMoved += await startLeave(trx, id, null);
      result.leavesStarted++;
    }

    // 2. Reminders at 1× the deadline.
    const dueIds = (await listingsWithProperty(trx)
      .join("countries as c", "c.code", "p.country_code")
      .where("l.status", "pending")
      .whereNull("l.review_reminded_at")
      .whereRaw("l.review_started_at <= now() - make_interval(hours => c.review_deadline_hours)")
      .orderBy("l.id")
      .pluck("l.id")) as number[];
    const due = await markReviewReminded(trx, dueIds);
    if (due.length) {
      const admins = (await trx("users").where({ role: "super_admin", status: "active" }).pluck("id")) as number[];
      for (const l of due) {
        const data = { listingId: l.id, titleAr: l.title_ar, titleEn: l.title_en };
        const to = new Set<number>(admins);
        if (l.assigned_supervisor_id !== null) to.add(l.assigned_supervisor_id);
        for (const userId of to) await notify(trx, userId, "review_overdue", { type: "listing", id: l.id }, data);
      }
      result.reminded = due.length;
    }

    // 3. Reassignment at 2× the deadline (once per submission).
    const late = (await listingsWithProperty(trx)
      .join("countries as c", "c.code", "p.country_code")
      .where("l.status", "pending")
      .whereNull("l.overdue_reassigned_at")
      .whereRaw("l.review_started_at <= now() - make_interval(hours => 2 * c.review_deadline_hours)")
      .orderBy("l.id")
      .forUpdate("p")
      .skipLocked()
      .select("l.id", "l.owner_id", "p.admin_area_id", "l.status", "l.assigned_supervisor_id", "l.title_ar", "l.title_en")) as Array<
      ListingRow & { title_ar: string | null; title_en: string | null }
    >;
    for (const row of late) {
      const exclude = row.assigned_supervisor_id === null ? [] : [row.assigned_supervisor_id];
      const to = await findAssignee(trx, { adminAreaId: row.admin_area_id, ownerId: row.owner_id, id: row.id }, exclude);
      if (await setAssignee(trx, row, to, { actorUserId: null, action: "listing_reassigned", reason: AUTO_REASONS.overdue })) {
        result.reassigned++;
        if (to !== null) await notify(trx, to, "review_reassigned", { type: "listing", id: row.id }, { listingId: row.id, titleAr: row.title_ar, titleEn: row.title_en });
      }
      await markOverdueReassigned(trx, row.id);
    }

    // 4. Office licence reminders (SPEC §3, §26): every 2 days from 7 days before expiry to the end of the grace period.
    result.licenseReminders = await runLicenseReminders(trx);

    // 5. Risk flags of pending listings re-checked (SPEC §31.1): a licence goes into grace with time alone.
    result.riskChecked = await refreshPendingListingRisk(trx);
    return result;
  });
}

/**
 * Runs the job every `intervalMs` (default 15 minutes) in this process; the first run after
 * `firstDelayMs`. Errors are logged (no personal data) and the next run tries again.
 * Returns a stop function.
 */
export function startAvailabilityScheduler(
  db: Knex,
  opts: { intervalMs?: number; firstDelayMs?: number; log?: (message: string) => void } = {},
): () => void {
  const log = opts.log ?? ((m: string) => console.log(m));
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runAvailabilityJob(db);
      if (!r.skipped && (r.leavesStarted || r.reminded || r.reassigned || r.licenseReminders)) {
        log(
          `Availability job: ${r.leavesStarted} leaves started (${r.listingsMoved} listings moved), ${r.reminded} overdue reminders, ${r.reassigned} reassigned, ${r.licenseReminders} licence reminders`,
        );
      }
    } catch (error) {
      log(`Availability job failed: ${(error as Error).message}`);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => void tick(), opts.firstDelayMs ?? 30_000);
  const every = setInterval(() => void tick(), opts.intervalMs ?? 15 * 60_000);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
