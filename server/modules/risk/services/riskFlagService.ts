import type { Knex } from "knex";
import { recordAudit, recordStatusChange, userDirectory, type AuditValues } from "../../../kernel";
import {
  AUTO_FLAG_LEVELS,
  CONDITION_CLEARED,
  compareFlags,
  DUPLICATE_MATCH_FLAG,
  type DuplicateMatchDecision,
  STAFF_FLAG_TYPE,
  type AutoFlagType,
  type RiskFlagDetails,
  type RiskFlagLevel,
  type RiskFlagSource,
  type RiskFlagStatus,
  type RiskFlagType,
  type RiskFlagView,
} from "../../../../app/modules/risk/shared";

/**
 * Listing risk flags (SPEC §31, milestone 7e-risk): the store and its rules. This module knows only its own table
 * and the kernel: the modules that own the facts compute the conditions (listings: DLS checks, identifiers,
 * location, licence; moderation: confirmations and staff decisions) and call these functions inside their own
 * transaction, after their own access checks. Every status change writes `status_history` (entity
 * `listing_risk_flag`) and `audit_log` (entity `listing`, so the audit browser's listing scope covers it).
 *
 * Staff only: nothing here reaches the lister (no notification, no loader data, SPEC §31.4).
 */

type Db = Knex | Knex.Transaction;

export class RiskFlagError extends Error {
  constructor(readonly code: "not_found" | "not_open" | "already_open" | "needs_match_decision") {
    super(code);
  }
}

/**
 * The auto flags the system re-checks: not `type_review` (raised only by the taxonomy migration) and not
 * `duplicate_match` (raised by the match check, cleared only by a staff decision, SPEC §40.1a).
 */
export type CheckedFlagType = Exclude<AutoFlagType, "type_review" | typeof DUPLICATE_MATCH_FLAG>;
export const CHECKED_FLAG_TYPES = (Object.keys(AUTO_FLAG_LEVELS) as AutoFlagType[]).filter((t): t is CheckedFlagType => t !== "type_review" && t !== DUPLICATE_MATCH_FLAG);

/** A condition that holds now, with its figures. */
export interface DesiredFlag {
  type: CheckedFlagType;
  details: RiskFlagDetails;
}

interface FlagRow {
  id: number;
  listing_id: number;
  type: RiskFlagType;
  level: RiskFlagLevel;
  source: RiskFlagSource;
  status: RiskFlagStatus;
  details: RiskFlagDetails;
  raised_by: number | null;
  raised_at: Date;
  decided_by: number | null;
  decided_at: Date | null;
  reason: string | null;
}

/** Same figures, whatever the key order (jsonb does not keep it); a missing figure and a null one are the same. */
export function sameDetails(a: RiskFlagDetails, b: RiskFlagDetails): boolean {
  const norm = (d: RiskFlagDetails) =>
    JSON.stringify(
      Object.keys(d)
        .filter((k) => d[k] !== null && d[k] !== undefined)
        .sort()
        .map((k) => [k, d[k]]),
    );
  return norm(a) === norm(b);
}

const auditDetails = (details: RiskFlagDetails): AuditValues => {
  const out: AuditValues = {};
  for (const [k, v] of Object.entries(details)) out[`details_${k}`] = v;
  return out;
};

/** A listing and its property (SPEC §40.1a): flags are the listing's; `property_id` is still written until OR-0c PR 5b. */
export interface FlagTarget {
  listingId: number;
  propertyId: number;
}

async function insertFlag(
  trx: Knex.Transaction,
  target: FlagTarget,
  flag: { type: RiskFlagType; level: RiskFlagLevel; source: RiskFlagSource; details: RiskFlagDetails; raisedBy: number | null; reason: string | null },
  ctx: { ipHash?: string | null } = {},
): Promise<number> {
  const [row] = (await trx("listing_risk_flags")
    .insert({
      listing_id: target.listingId,
      property_id: target.propertyId,
      type: flag.type,
      level: flag.level,
      source: flag.source,
      details: JSON.stringify(flag.details),
      raised_by: flag.raisedBy,
      reason: flag.reason,
    })
    .returning("id")) as Array<{ id: number | string }>;
  const id = Number(row!.id);
  await recordStatusChange(trx, { entityType: "listing_risk_flag", entityId: id, from: null, to: "open", actorUserId: flag.raisedBy, reason: flag.reason });
  await recordAudit(trx, {
    actorUserId: flag.raisedBy,
    action: "risk_flag_raised",
    entityType: "listing",
    entityId: target.listingId,
    after: { flag_id: id, type: flag.type, level: flag.level, source: flag.source, ...auditDetails(flag.details) },
    reason: flag.reason,
    ipHash: ctx.ipHash ?? null,
  });
  return id;
}

async function closeFlag(
  trx: Knex.Transaction,
  flag: Pick<FlagRow, "id" | "listing_id" | "type" | "level">,
  decision: Exclude<RiskFlagStatus, "open">,
  actorId: number | null,
  reason: string,
  ctx: { ipHash?: string | null } = {},
): Promise<void> {
  const updated = await trx("listing_risk_flags")
    .where({ id: flag.id, status: "open" })
    .update({ status: decision, decided_by: actorId, decided_at: trx.fn.now(), reason });
  if (!updated) throw new RiskFlagError("not_open");
  await recordStatusChange(trx, { entityType: "listing_risk_flag", entityId: flag.id, from: "open", to: decision, actorUserId: actorId, reason });
  await recordAudit(trx, {
    actorUserId: actorId,
    action: decision === "resolved" ? "risk_flag_resolved" : "risk_flag_dismissed",
    entityType: "listing",
    entityId: flag.listing_id,
    before: { flag_id: flag.id, status: "open" },
    after: { flag_id: flag.id, type: flag.type, level: flag.level, status: decision },
    reason,
    ipHash: ctx.ipHash ?? null,
  });
}

/**
 * Brings the listing's re-checked auto flags in line with the conditions that hold now (SPEC §31.1), in the
 * caller's transaction (the caller holds the listing's row lock):
 * - a condition with no open flag raises one — unless staff already resolved or dismissed a flag of that type
 *   with exactly these figures (the decision stands until the figures change);
 * - an open flag whose figures changed gets the new figures (audited);
 * - an open auto flag whose condition no longer holds is resolved by the system, "condition cleared".
 * `type_review` and staff flags are never touched here.
 */
export async function syncAutoFlags(trx: Knex.Transaction, target: FlagTarget, desired: DesiredFlag[]): Promise<void> {
  const { listingId } = target;
  const open = (await trx("listing_risk_flags")
    .where({ listing_id: listingId, status: "open", source: "auto" })
    .whereIn("type", CHECKED_FLAG_TYPES)
    .forUpdate()
    .select("id", "listing_id", "type", "level", "details")) as Array<Pick<FlagRow, "id" | "listing_id" | "type" | "level" | "details">>;
  const openByType = new Map(open.map((f) => [f.type, f]));
  const want = new Map(desired.map((d) => [d.type, d]));

  for (const type of CHECKED_FLAG_TYPES) {
    const d = want.get(type);
    const current = openByType.get(type);
    if (d && current) {
      if (sameDetails(current.details, d.details)) continue;
      await trx("listing_risk_flags").where({ id: current.id }).update({ details: JSON.stringify(d.details) });
      await recordAudit(trx, {
        actorUserId: null,
        action: "risk_flag_updated",
        entityType: "listing",
        entityId: listingId,
        before: { flag_id: current.id, ...auditDetails(current.details) },
        after: { flag_id: current.id, ...auditDetails(d.details) },
      });
    } else if (d) {
      const last = (await trx("listing_risk_flags")
        .where({ listing_id: listingId, type })
        .whereNot("status", "open")
        .orderBy([
          { column: "decided_at", order: "desc" },
          { column: "id", order: "desc" },
        ])
        .first("decided_by", "details")) as Pick<FlagRow, "decided_by" | "details"> | undefined;
      if (last && last.decided_by !== null && sameDetails(last.details, d.details)) continue;
      await insertFlag(trx, target, { type, level: AUTO_FLAG_LEVELS[type], source: "auto", details: d.details, raisedBy: null, reason: null });
    } else if (current) {
      await closeFlag(trx, current, "resolved", null, CONDITION_CLEARED);
    }
  }
}

/** Raises a staff flag (SPEC §31.1). The caller has checked the actor's scope; one open staff flag per listing. */
export async function raiseStaffFlag(
  trx: Knex.Transaction,
  input: FlagTarget & { actorId: number; level: RiskFlagLevel; reason: string },
  ctx: { ipHash?: string | null } = {},
): Promise<number> {
  const existing = await trx("listing_risk_flags").where({ listing_id: input.listingId, type: STAFF_FLAG_TYPE, status: "open" }).first("id");
  if (existing) throw new RiskFlagError("already_open");
  return insertFlag(trx, input, { type: STAFF_FLAG_TYPE, level: input.level, source: "staff", details: {}, raisedBy: input.actorId, reason: input.reason }, ctx);
}

/** Resolves or dismisses one open flag of the listing, with a reason (SPEC §31.1). The caller has checked the actor's scope. */
export async function decideFlag(
  trx: Knex.Transaction,
  input: { listingId: number; flagId: number; actorId: number; decision: Exclude<RiskFlagStatus, "open">; reason: string },
  ctx: { ipHash?: string | null } = {},
): Promise<void> {
  const flag = (await trx("listing_risk_flags").where({ id: input.flagId, listing_id: input.listingId }).forUpdate().first("id", "listing_id", "type", "level", "status")) as
    | Pick<FlagRow, "id" | "listing_id" | "type" | "level" | "status">
    | undefined;
  if (!flag) throw new RiskFlagError("not_found");
  if (flag.status !== "open") throw new RiskFlagError("not_open");
  // A match is cleared only by one of its own staff decisions (SPEC §40.1a), never a plain resolve or dismiss.
  if (flag.type === DUPLICATE_MATCH_FLAG) throw new RiskFlagError("needs_match_decision");
  await closeFlag(trx, flag, input.decision, input.actorId, input.reason, ctx);
}

// ── The match check's flag (OR-0c, SPEC §40.1a) ─────────────────────────────────────────────────────────────────────

/**
 * Raises the listing's `duplicate_match` flag, or updates the figures of the open one (audited), in the caller's
 * transaction. The listings module's match check calls it; nothing here ever resolves the flag. Returns whether a new
 * flag was raised.
 */
export async function raiseDuplicateMatchFlag(trx: Knex.Transaction, target: FlagTarget, details: RiskFlagDetails): Promise<boolean> {
  const open = (await trx("listing_risk_flags")
    .where({ listing_id: target.listingId, type: DUPLICATE_MATCH_FLAG, status: "open" })
    .forUpdate()
    .first("id", "details")) as Pick<FlagRow, "id" | "details"> | undefined;
  if (open) {
    if (sameDetails(open.details, details)) return false;
    await trx("listing_risk_flags").where({ id: open.id }).update({ details: JSON.stringify(details) });
    await recordAudit(trx, {
      actorUserId: null,
      action: "risk_flag_updated",
      entityType: "listing",
      entityId: target.listingId,
      before: { flag_id: open.id, ...auditDetails(open.details) },
      after: { flag_id: open.id, ...auditDetails(details) },
    });
    return false;
  }
  await insertFlag(trx, target, { type: DUPLICATE_MATCH_FLAG, level: AUTO_FLAG_LEVELS[DUPLICATE_MATCH_FLAG], source: "auto", details, raisedBy: null, reason: null });
  return true;
}

/** Whether the listing has an open `duplicate_match` flag. */
export async function hasOpenDuplicateMatch(db: Db, listingId: number): Promise<boolean> {
  return Boolean(await db("listing_risk_flags").where({ listing_id: listingId, type: DUPLICATE_MATCH_FLAG, status: "open" }).first("id"));
}

/**
 * The listings staff decided are a different property (dismissed `duplicate_match` flags of this listing): the match
 * check leaves them out from then on, so "different property" stands until another listing matches.
 */
export async function dismissedMatchIds(db: Db, listingId: number): Promise<Set<number>> {
  const rows = (await db("listing_risk_flags").where({ listing_id: listingId, type: DUPLICATE_MATCH_FLAG, status: "dismissed" }).select("details")) as Array<Pick<FlagRow, "details">>;
  const out = new Set<number>();
  for (const r of rows) {
    const ids = r.details?.matchedListingIds;
    if (typeof ids === "string") for (const id of ids.split(",")) if (/^\d+$/.test(id)) out.add(Number(id));
  }
  return out;
}

/**
 * A staff decision on the open `duplicate_match` flag (SPEC §40.1a): "different property" dismisses it (the matched
 * listings are left out of later checks), "same property" resolves it (the caller returns the listing to its lister;
 * a later check raises a new flag if the match still holds). The caller checked the actor's scope and rights.
 */
export async function decideDuplicateMatchFlag(
  trx: Knex.Transaction,
  input: { listingId: number; actorId: number; decision: DuplicateMatchDecision; reason: string },
  ctx: { ipHash?: string | null } = {},
): Promise<number> {
  const flag = (await trx("listing_risk_flags")
    .where({ listing_id: input.listingId, type: DUPLICATE_MATCH_FLAG, status: "open" })
    .forUpdate()
    .first("id", "listing_id", "type", "level")) as Pick<FlagRow, "id" | "listing_id" | "type" | "level"> | undefined;
  if (!flag) throw new RiskFlagError("not_open");
  await closeFlag(trx, flag, input.decision === "different_property" ? "dismissed" : "resolved", input.actorId, input.reason, ctx);
  return flag.id;
}

/**
 * Resolves the listing's open flags of the given types by a staff member, e.g. the approver's "location checked"
 * or a type correction. Types with no open flag are skipped. Returns the types it resolved.
 */
export async function resolveOpenFlags(
  trx: Knex.Transaction,
  listingId: number,
  resolutions: Array<{ type: RiskFlagType; reason: string }>,
  actorId: number,
  ctx: { ipHash?: string | null } = {},
): Promise<RiskFlagType[]> {
  if (!resolutions.length) return [];
  const open = (await trx("listing_risk_flags")
    .where({ listing_id: listingId, status: "open" })
    .whereIn(
      "type",
      resolutions.map((r) => r.type),
    )
    .forUpdate()
    .orderBy("id")
    .select("id", "listing_id", "type", "level")) as Array<Pick<FlagRow, "id" | "listing_id" | "type" | "level">>;
  for (const flag of open) await closeFlag(trx, flag, "resolved", actorId, resolutions.find((r) => r.type === flag.type)!.reason, ctx);
  return open.map((f) => f.type);
}

/** The open flags of one listing (type, level, id), most serious first. */
export async function openFlagsOf(db: Db, listingId: number): Promise<Array<{ id: number; type: RiskFlagType; level: RiskFlagLevel }>> {
  const rows = (await db("listing_risk_flags").where({ listing_id: listingId, status: "open" }).select("id", "type", "level")) as Array<{ id: number | string; type: RiskFlagType; level: RiskFlagLevel }>;
  return rows.map((r) => ({ id: Number(r.id), type: r.type, level: r.level })).sort(compareFlags);
}

/** Open flags of several listings at once (queues): id → flags, most serious first. */
export async function openFlagsByListing(db: Db, listingIds: number[]): Promise<Map<number, Array<{ type: RiskFlagType; level: RiskFlagLevel }>>> {
  const out = new Map<number, Array<{ type: RiskFlagType; level: RiskFlagLevel }>>();
  if (!listingIds.length) return out;
  const rows = (await db("listing_risk_flags").whereIn("listing_id", [...new Set(listingIds)]).where({ status: "open" }).select("listing_id", "type", "level")) as Array<{
    listing_id: number;
    type: RiskFlagType;
    level: RiskFlagLevel;
  }>;
  for (const r of rows) {
    const list = out.get(r.listing_id) ?? [];
    list.push({ type: r.type, level: r.level });
    out.set(r.listing_id, list);
  }
  for (const list of out.values()) list.sort(compareFlags);
  return out;
}

const DECIDED_SHOWN = 20;

/** The review screen's flags: every open flag (most serious first), then the latest decided ones, with names. */
export async function listingFlags(db: Db, listingId: number): Promise<{ open: RiskFlagView[]; decided: RiskFlagView[] }> {
  const open = (await db("listing_risk_flags").where({ listing_id: listingId, status: "open" }).select("*")) as FlagRow[];
  const decided = (await db("listing_risk_flags")
    .where({ listing_id: listingId })
    .whereNot("status", "open")
    .orderBy([
      { column: "decided_at", order: "desc" },
      { column: "id", order: "desc" },
    ])
    .limit(DECIDED_SHOWN)
    .select("*")) as FlagRow[];
  const ids = [...open, ...decided].flatMap((r) => [r.raised_by, r.decided_by]).filter((v): v is number => v !== null);
  const names = ids.length ? await userDirectory().displayNames(db, [...new Set(ids)]) : new Map<number, string>();
  const view = (r: FlagRow): RiskFlagView => ({
    id: Number(r.id),
    type: r.type,
    level: r.level,
    source: r.source,
    status: r.status,
    details: r.details ?? {},
    raisedBy: r.raised_by === null ? null : (names.get(r.raised_by) ?? null),
    raisedAt: new Date(r.raised_at).toISOString(),
    decidedBy: r.decided_by === null ? null : (names.get(r.decided_by) ?? null),
    decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
    reason: r.reason,
  });
  return { open: open.map(view).sort(compareFlags), decided: decided.map(view) };
}

/** Keeps the listings (`column`, e.g. `l.id`) that have an open flag of `type`: a filter for other modules' queues. */
export function whereOpenFlag<Q extends Knex.QueryBuilder>(q: Q, type: RiskFlagType, column = "l.id"): Q {
  return q.whereExists((e) => e.select(e.client.raw("1")).from("listing_risk_flags as rf").whereRaw("rf.listing_id = ??", [column]).where({ "rf.type": type, "rf.status": "open" })) as Q;
}
