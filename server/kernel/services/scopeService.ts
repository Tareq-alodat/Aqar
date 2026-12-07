import type { Knex } from "knex";
import type { Role } from "../../../app/kernel/shared/constants";
import { staffDirectory } from "../ports";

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
  return (await staffDirectory().isActiveSupervisor(db, user.id)) ? "ok" : "forbidden";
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

/** Whether `areaId` is inside the supervisor's scope (the area itself or a descendant of a scope area). */
export async function isAreaInScope(db: Db, supervisorId: number, areaId: number | null): Promise<boolean> {
  if (areaId === null) return false;
  const r = await db.raw<{ rows: Array<{ ok: boolean }> }>(`SELECT ${inScopeSql("?::int")} AS ok`, [areaId, supervisorId]);
  return Boolean(r.rows[0]?.ok);
}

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

