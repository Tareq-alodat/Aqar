import type { Knex } from "knex";
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, type AuditAction, type AuditEntityType, type AuditValues } from "./auditService";
import { countryCodesByEntityId } from "./countryAdminService";
import { userDirectory } from "../ports";
import type { Actor } from "./scopeService";

/**
 * The audit-log browser (SPEC §9, milestone 7g): read-only. The super_admin sees every entry; a supervisor sees the
 * entries about things inside their scope (each module registers which of its entity types are scoped and how,
 * like the readiness checks) plus their own actions; nobody else sees any. Never the IP hash. Personal values were
 * never stored (`recordAudit` records "[changed]"), so `before` / `after` are shown as stored.
 */

type Db = Knex | Knex.Transaction;

export interface AuditScopeProvider {
  entityType: AuditEntityType;
  /** A query selecting one column: the ids of this entity type inside the supervisor's scope. */
  inScopeIds(db: Db, actor: Actor): Knex.QueryBuilder;
}

const REGISTRY = Symbol.for("aqar.kernel.auditScopes");
type Store = { [REGISTRY]?: Map<AuditEntityType, AuditScopeProvider> };
const registry = () => ((globalThis as Store)[REGISTRY] ??= new Map());

/** Registers how a module's entity type is limited to a supervisor's scope (composition root; tests too). */
export function registerAuditScope(p: AuditScopeProvider): void {
  registry().set(p.entityType, p);
}

export class AuditBrowserError extends Error {
  constructor(readonly code: "forbidden") {
    super(code);
  }
}

export interface AuditFilters {
  action?: AuditAction;
  entityType?: AuditEntityType;
  entityId?: number;
  actorId?: number;
  /** YYYY-MM-DD, Jordan time, inclusive. */
  from?: string;
  to?: string;
  page?: number;
}

export interface AuditEntryView {
  id: number;
  actorUserId: number | null;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: number | null;
  /** For a country entry: its code (the entity id is the ISO numeric code). */
  entityLabel: string | null;
  before: AuditValues | null;
  after: AuditValues | null;
  reason: string | null;
  createdAt: string;
}

export const AUDIT_PAGE_SIZE = 50;
const TIME_ZONE = "Asia/Amman";

export { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES };

/** Entries newest first, `AUDIT_PAGE_SIZE` per page, with `hasMore`. */
export async function listAuditEntries(db: Knex, actor: Actor, filters: AuditFilters = {}): Promise<{ entries: AuditEntryView[]; page: number; hasMore: boolean }> {
  if (actor.role !== "super_admin" && actor.role !== "supervisor") throw new AuditBrowserError("forbidden");
  const page = Math.max(1, filters.page ?? 1);
  const q = db("audit_log as l");
  if (actor.role === "supervisor") {
    q.where((w) => {
      w.where("l.actor_user_id", actor.id);
      for (const p of registry().values()) {
        w.orWhere((s) => s.where("l.entity_type", p.entityType).whereIn("l.entity_id", p.inScopeIds(db, actor)));
      }
    });
  }
  if (filters.action) q.where("l.action", filters.action);
  if (filters.entityType) q.where("l.entity_type", filters.entityType);
  if (filters.entityId !== undefined) q.where("l.entity_id", filters.entityId);
  if (filters.actorId !== undefined) q.where("l.actor_user_id", filters.actorId);
  if (filters.from) q.whereRaw("l.created_at >= (?::date)::timestamp AT TIME ZONE ?", [filters.from, TIME_ZONE]);
  if (filters.to) q.whereRaw("l.created_at < ((?::date + 1)::timestamp AT TIME ZONE ?)", [filters.to, TIME_ZONE]);
  const rows = (await q
    .orderBy("l.id", "desc")
    .offset((page - 1) * AUDIT_PAGE_SIZE)
    .limit(AUDIT_PAGE_SIZE + 1)
    .select("l.id", "l.actor_user_id", "l.action", "l.entity_type", "l.entity_id", "l.before", "l.after", "l.reason", "l.created_at")) as Array<{
    id: string | number;
    actor_user_id: number | null;
    action: string;
    entity_type: string;
    entity_id: string | number | null;
    before: AuditValues | null;
    after: AuditValues | null;
    reason: string | null;
    created_at: Date;
  }>;
  const hasMore = rows.length > AUDIT_PAGE_SIZE;
  const list = rows.slice(0, AUDIT_PAGE_SIZE);
  const actorIds = [...new Set(list.map((r) => r.actor_user_id).filter((v): v is number => v !== null))];
  const countryIds = [...new Set(list.filter((r) => r.entity_type === "country" && r.entity_id !== null).map((r) => Number(r.entity_id)))];
  const names = await userDirectory().displayNames(db, actorIds);
  const countries = await countryCodesByEntityId(db, countryIds);
  return {
    page,
    hasMore,
    entries: list.map((r) => {
      const entityId = r.entity_id === null ? null : Number(r.entity_id);
      return {
        id: Number(r.id),
        actorUserId: r.actor_user_id,
        actorName: r.actor_user_id === null ? null : (names.get(r.actor_user_id) ?? null),
        action: r.action,
        entityType: r.entity_type,
        entityId,
        entityLabel: r.entity_type === "country" && entityId !== null ? (countries.get(entityId) ?? null) : null,
        before: r.before,
        after: r.after,
        reason: r.reason,
        createdAt: r.created_at.toISOString(),
      };
    }),
  };
}
