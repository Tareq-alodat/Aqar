import type { Knex } from "knex";
import { OPEN_LISTING_STATUSES, type Role } from "../../../app/kernel/shared/constants";

/**
 * Supervisor scope (SPEC §3, §13; CLAUDE.md rule 10): the only place that
 * decides which listings a back-office user may see or act on. A supervisor's
 * scope is a set of admin areas, descendants included; the super_admin sees
 * everything. Filtering happens here, in SQL — never only in the UI — and an
 * out-of-scope id is reported as not found by the callers.
 */

type Db = Knex | Knex.Transaction;

/** Who is acting: the signed-in user's id and role (read from the database on this request). */
export interface Actor {
  id: number;
  role: Role;
}

/**
 * Back-office access (SPEC §9): the super_admin, or a supervisor whose profile
 * is active. `password` while a one-time password must be changed first.
 */
export async function getStaffAccess(
  db: Db,
  user: Actor & { mustChangePassword?: boolean },
): Promise<"ok" | "forbidden" | "password"> {
  if (user.role !== "super_admin" && user.role !== "supervisor") return "forbidden";
  if (user.mustChangePassword) return "password";
  if (user.role === "super_admin") return "ok";
  const profile = await db("supervisor_profiles").where({ user_id: user.id, is_active: true }).first("user_id");
  return profile ? "ok" : "forbidden";
}

/**
 * True when the listing's area (or one of its ancestors) is in the
 * supervisor's scope. Binding: the supervisor id. `areaColumn` must be a
 * trusted column reference such as `p.admin_area_id`.
 */
// Aliases inside are prefixed (`scope_`), so they never shadow the caller's tables (e.g. `a`).
const inScopeSql = (areaColumn: string) => `EXISTS (
  WITH RECURSIVE scope_up AS (
    SELECT scope_area.id, scope_area.parent_id FROM admin_areas scope_area WHERE scope_area.id = ${areaColumn}
    UNION ALL
    SELECT scope_area.id, scope_area.parent_id FROM admin_areas scope_area JOIN scope_up ON scope_area.id = scope_up.parent_id
  )
  SELECT 1 FROM scope_up JOIN supervisor_scopes scope_s ON scope_s.admin_area_id = scope_up.id WHERE scope_s.supervisor_id = ?
)`;

const COLUMN = /^[a-z_]+\.[a-z_]+$/;

/**
 * Limits a listings query (`properties` aliased as `alias`) to what `actor`
 * may see in the back office: everything for the super_admin, the scope for a
 * supervisor (listings without an area are the super_admin's only), nothing
 * for anyone else.
 */
export function whereListingInScope<T extends Knex.QueryBuilder>(qb: T, actor: Actor, alias = "p"): T {
  const column = `${alias}.admin_area_id`;
  if (!COLUMN.test(column)) throw new Error("invalid alias");
  if (actor.role === "super_admin") return qb;
  if (actor.role === "supervisor") return qb.whereRaw(inScopeSql(column), [actor.id]) as T;
  return qb.whereRaw("false") as T;
}

/** Whether `areaId` is inside the supervisor's scope (the area itself or a descendant of a scope area). */
export async function isAreaInScope(db: Db, supervisorId: number, areaId: number | null): Promise<boolean> {
  if (areaId === null) return false;
  const r = await db.raw<{ rows: Array<{ ok: boolean }> }>(`SELECT ${inScopeSql("?::int")} AS ok`, [areaId, supervisorId]);
  return Boolean(r.rows[0]?.ok);
}

/**
 * Self-review guard (milestone 7a): staff never act on a listing they own.
 * Assignment skips the owner, and every back-office listing action checks
 * this before doing anything.
 */
export function isOwnListing(actor: Pick<Actor, "id">, listing: { ownerId: number }): boolean {
  return actor.id === listing.ownerId;
}

/**
 * The supervisor a listing in `adminAreaId` goes to (SPEC §4.2): the deepest
 * scope area on the listing's area path wins; ties → fewer open listings,
 * then the lowest id. Only supervisors with an active profile and an active
 * account; never the listing's owner or anyone in `exclude`. Null → the
 * super_admin's queue.
 */
export async function findAssignee(
  db: Db,
  listing: { adminAreaId: number | null; ownerId: number; id?: number },
  exclude: number[] = [],
): Promise<number | null> {
  if (listing.adminAreaId === null) return null;
  const r = await db.raw<{ rows: Array<{ supervisor_id: number }> }>(
    `WITH RECURSIVE up AS (
       SELECT id, parent_id, 0 AS depth FROM admin_areas WHERE id = ?
       UNION ALL
       SELECT a.id, a.parent_id, up.depth + 1 FROM admin_areas a JOIN up ON a.id = up.parent_id
     ),
     candidates AS (
       SELECT s.supervisor_id, min(up.depth) AS depth
         FROM supervisor_scopes s
         JOIN up ON up.id = s.admin_area_id
         JOIN supervisor_profiles sp ON sp.user_id = s.supervisor_id AND sp.is_active
         JOIN users u ON u.id = s.supervisor_id AND u.status = 'active' AND u.role = 'supervisor'
        WHERE s.supervisor_id <> ? AND NOT (s.supervisor_id = ANY(?::int[]))
          AND ${AVAILABLE_SQL}
        GROUP BY s.supervisor_id
     )
     SELECT c.supervisor_id
       FROM candidates c
      ORDER BY c.depth,
               (SELECT count(*) FROM properties p
                 WHERE p.assigned_supervisor_id = c.supervisor_id AND p.status = ANY(?::text[])),
               c.supervisor_id
      LIMIT 1`,
    [listing.adminAreaId, listing.ownerId, exclude, ...availableBindings(listing.id), [...OPEN_LISTING_STATUSES]],
  );
  return r.rows[0]?.supervisor_id ?? null;
}

/**
 * Availability (SPEC §4.2 B): not on leave today (Jordan time) and under their workload cap
 * (open listings, not counting `listingId` itself). SQL over the aliases `s` (supervisor_scopes)
 * and `sp` (supervisor_profiles); bindings from `availableBindings`.
 */
export const LEAVE_TIME_ZONE = "Asia/Amman";
const NOT_ON_LEAVE_SQL = `NOT EXISTS (
    SELECT 1 FROM supervisor_leaves l
     WHERE l.supervisor_id = s.supervisor_id AND l.cancelled_at IS NULL
       AND (now() AT TIME ZONE '${LEAVE_TIME_ZONE}')::date BETWEEN l.starts_on AND l.ends_on)`;
const UNDER_CAP_SQL = `(SELECT count(*) FROM properties op
        WHERE op.assigned_supervisor_id = s.supervisor_id AND op.status = ANY(?::text[]) AND op.id <> ?) < sp.max_open_listings`;
const AVAILABLE_SQL = `${NOT_ON_LEAVE_SQL} AND ${UNDER_CAP_SQL}`;
const availableBindings = (listingId: number | undefined) => [[...OPEN_LISTING_STATUSES], listingId ?? 0];

/**
 * Whether `supervisorId` can take a listing now (SPEC §4.2): an active supervisor whose scope
 * contains it, not its owner, not on leave and under their cap (the listing itself not counted).
 * `ignoreCap`: the super_admin's deliberate reassignment may go over a supervisor's cap.
 */
export async function canBeAssigned(
  db: Db,
  supervisorId: number,
  listing: { adminAreaId: number | null; ownerId: number; id?: number },
  opts: { ignoreCap?: boolean } = {},
): Promise<boolean> {
  if (supervisorId === listing.ownerId) return false;
  const active = await db("supervisor_profiles as sp")
    .join("users as u", "u.id", "sp.user_id")
    .where({ "sp.user_id": supervisorId, "sp.is_active": true, "u.status": "active", "u.role": "supervisor" })
    .first("sp.user_id");
  if (!active || !(await isAreaInScope(db, supervisorId, listing.adminAreaId))) return false;
  const status = await supervisorAvailability(db, supervisorId, listing.id);
  return !status.onLeave && (opts.ignoreCap || !status.atCapacity);
}

export interface Availability {
  onLeave: boolean;
  /** Last day of the current leave (YYYY-MM-DD), when on leave. */
  leaveUntil: string | null;
  atCapacity: boolean;
  openListings: number;
  maxOpenListings: number;
}

/** A supervisor's availability now; `listingId` is left out of the open count (it is the one being placed). */
export async function supervisorAvailability(db: Db, supervisorId: number, listingId?: number): Promise<Availability> {
  const r = await db.raw<{ rows: Array<{ until: string | null; open: number; max: number }> }>(
    `SELECT (SELECT to_char(max(l.ends_on), 'YYYY-MM-DD') FROM supervisor_leaves l
              WHERE l.supervisor_id = sp.user_id AND l.cancelled_at IS NULL
                AND (now() AT TIME ZONE '${LEAVE_TIME_ZONE}')::date BETWEEN l.starts_on AND l.ends_on) AS until,
            (SELECT count(*)::int FROM properties p
              WHERE p.assigned_supervisor_id = sp.user_id AND p.status = ANY(?::text[]) AND p.id <> ?) AS open,
            sp.max_open_listings AS max
       FROM supervisor_profiles sp WHERE sp.user_id = ?`,
    [[...OPEN_LISTING_STATUSES], listingId ?? 0, supervisorId],
  );
  const row = r.rows[0];
  if (!row) return { onLeave: false, leaveUntil: null, atCapacity: false, openListings: 0, maxOpenListings: 0 };
  return { onLeave: row.until !== null, leaveUntil: row.until, atCapacity: row.open >= row.max, openListings: row.open, maxOpenListings: row.max };
}

/** A supervisor a listing can go to, as listers and the reassign picker see them: name and title only (no personal data). */
export interface AssignableSupervisor {
  id: number;
  name: string;
  titleAr: string | null;
  titleEn: string | null;
}

/**
 * Every supervisor who can take a listing in `adminAreaId` now (SPEC §4.2): active profile and
 * account, the area inside their scope, never the listing's owner, not on leave and under their
 * cap (the lister's choice). Deepest scope first, then by name. The same rules as
 * `canBeAssigned` and `findAssignee`. `ignoreCap`: the super_admin's reassign picker.
 */
export async function listAssignable(
  db: Db,
  listing: { adminAreaId: number | null; ownerId: number; id?: number },
  opts: { ignoreCap?: boolean } = {},
): Promise<AssignableSupervisor[]> {
  if (listing.adminAreaId === null) return [];
  const available = opts.ignoreCap ? NOT_ON_LEAVE_SQL : AVAILABLE_SQL;
  const r = await db.raw<{ rows: Array<{ id: number; name: string; title_ar: string | null; title_en: string | null }> }>(
    `WITH RECURSIVE up AS (
       SELECT id, parent_id, 0 AS depth FROM admin_areas WHERE id = ?
       UNION ALL
       SELECT a.id, a.parent_id, up.depth + 1 FROM admin_areas a JOIN up ON a.id = up.parent_id
     )
     SELECT u.id, u.name, sp.title_ar, sp.title_en
       FROM supervisor_scopes s
       JOIN up ON up.id = s.admin_area_id
       JOIN supervisor_profiles sp ON sp.user_id = s.supervisor_id AND sp.is_active
       JOIN users u ON u.id = s.supervisor_id AND u.status = 'active' AND u.role = 'supervisor'
      WHERE s.supervisor_id <> ? AND ${available}
      GROUP BY u.id, u.name, sp.title_ar, sp.title_en
      ORDER BY min(up.depth), u.name, u.id`,
    [listing.adminAreaId, listing.ownerId, ...(opts.ignoreCap ? [] : availableBindings(listing.id))],
  );
  return r.rows.map((row) => ({ id: row.id, name: row.name, titleAr: row.title_ar, titleEn: row.title_en }));
}

// ── Agent applications and offices (SPEC §3, milestone 7c) ────────────────────

/**
 * Limits a query to rows whose area column (`areaColumn`, a trusted `alias.column`) the actor
 * may see: everything for the super_admin, the scope for a supervisor (descendants included),
 * nothing for anyone else. Agent applications use their office area; companies theirs.
 */
export function whereAreaInScope<T extends Knex.QueryBuilder>(qb: T, actor: Actor, areaColumn: string): T {
  if (!COLUMN.test(areaColumn)) throw new Error("invalid column");
  if (actor.role === "super_admin") return qb;
  if (actor.role === "supervisor") return qb.whereRaw(inScopeSql(areaColumn), [actor.id]) as T;
  return qb.whereRaw("false") as T;
}

/** Open agent applications per supervisor (the tie-break for application assignment). */
const OPEN_APPLICATIONS_SQL = `(SELECT count(*) FROM agent_applications aa
   WHERE aa.assigned_supervisor_id = c.supervisor_id AND aa.status IN ('submitted', 'under_review', 'info_requested'))`;

/**
 * The supervisor an agent application for an office in `areaId` goes to (SPEC §3): the deepest
 * scope on the area's path; ties → fewer open applications, then the lowest id. Active profile
 * and account, not on leave; the listing workload cap does not apply (it counts listings).
 * Never the applicant or anyone in `exclude`. Null → the super_admin's queue.
 */
export async function findAreaAssignee(db: Db, areaId: number, applicantId: number, exclude: number[] = []): Promise<number | null> {
  const r = await db.raw<{ rows: Array<{ supervisor_id: number }> }>(
    `WITH RECURSIVE up AS (
       SELECT id, parent_id, 0 AS depth FROM admin_areas WHERE id = ?
       UNION ALL
       SELECT a.id, a.parent_id, up.depth + 1 FROM admin_areas a JOIN up ON a.id = up.parent_id
     ),
     c AS (
       SELECT s.supervisor_id, min(up.depth) AS depth
         FROM supervisor_scopes s
         JOIN up ON up.id = s.admin_area_id
         JOIN supervisor_profiles sp ON sp.user_id = s.supervisor_id AND sp.is_active
         JOIN users u ON u.id = s.supervisor_id AND u.status = 'active' AND u.role = 'supervisor'
        WHERE s.supervisor_id <> ? AND NOT (s.supervisor_id = ANY(?::int[])) AND ${NOT_ON_LEAVE_SQL}
        GROUP BY s.supervisor_id
     )
     SELECT c.supervisor_id FROM c ORDER BY c.depth, ${OPEN_APPLICATIONS_SQL}, c.supervisor_id LIMIT 1`,
    [areaId, applicantId, exclude],
  );
  return r.rows[0]?.supervisor_id ?? null;
}

/**
 * Supervisors an application for an office in `areaId` can be reassigned to (super_admin):
 * active, the area in their scope, not on leave, never the applicant. Deepest scope first.
 */
export async function listApplicationAssignees(db: Db, areaId: number, applicantId: number): Promise<AssignableSupervisor[]> {
  return listAssignable(db, { adminAreaId: areaId, ownerId: applicantId }, { ignoreCap: true });
}

/** Whether `supervisorId` can take an application for an office in `areaId` now (same rules as above). */
export async function canTakeApplication(db: Db, supervisorId: number, areaId: number, applicantId: number): Promise<boolean> {
  return (await listApplicationAssignees(db, areaId, applicantId)).some((s) => s.id === supervisorId);
}
