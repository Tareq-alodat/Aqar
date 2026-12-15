import type { Knex } from "knex";
import { allQueries, recordAudit, recordStatusChange } from "../../../kernel";
import { keepsPlace, outranks, SERIES_KEY, type SourceKind } from "./precedence";

type Db = Knex | Knex.Transaction;

export class OfficialStatsError extends Error {
  constructor(
    readonly code: "not_found" | "not_pending" | "not_active" | "reason_required",
    message?: string,
  ) {
    super(message ?? code);
  }
}

export interface PendingStat {
  id: number;
  countryCode: string;
  sourceCode: string;
  sourceKind: SourceKind;
  metricCode: string;
  metricAr: string;
  metricEn: string;
  geography: string;
  propertyType: string;
  periodType: string;
  periodStart: string;
  periodEnd: string;
  value: string | null;
  unit: string;
  derivation: string;
  derivationNote: string | null;
  sourceUrl: string;
  verificationTier: string;
  status: string;
  /** Why the row is superseded / rejected / retired (staff only). */
  statusReason: string | null;
  createdAt: string;
}

const PAGE_SIZE = 50;
/**
 * A DATE column as "YYYY-MM-DD". The pg type parser (knexfile.ts) returns DATE as that string already; a Date (another
 * client) is formatted from its LOCAL parts, because node-pg builds it at local midnight — toISOString() would give the
 * previous day on a server east of UTC.
 */
export const d = (v: Date | string | null): string | null => {
  if (v === null) return null;
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  return String(v).slice(0, 10);
};

export type StatStatus = "pending" | "active" | "superseded" | "rejected" | "retired";
export const STAT_STATUSES: readonly StatStatus[] = ["pending", "active", "superseded", "rejected", "retired"];

/**
 * Serialises every decision on one series (the unique key without source_kind) inside the caller's transaction, so two
 * concurrent approvals of rival rows cannot both see "no active row" and both activate. The partial unique index
 * `official_market_stats_one_active` is the database backstop.
 */
export async function lockSeries(trx: Knex.Transaction, row: Record<string, unknown>): Promise<void> {
  const key = SERIES_KEY.map((f) => (f === "period_start" || f === "period_end" ? d(row[f] as string | Date) : String(row[f]))).join("\u0001");
  await trx.raw("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", [`official_stat:${key}`]);
}

const toView = (r: Record<string, unknown>): PendingStat => ({
  id: Number(r.id),
  countryCode: String(r.country_code),
  sourceCode: String(r.source_code),
  sourceKind: r.source_kind as SourceKind,
  metricCode: String(r.metric_code),
  metricAr: String(r.metric_ar),
  metricEn: String(r.metric_en),
  geography: String(r.geography),
  propertyType: String(r.property_type),
  periodType: String(r.period_type),
  periodStart: d(r.period_start as Date)!,
  periodEnd: d(r.period_end as Date)!,
  value: r.value === null ? null : String(r.value),
  unit: String(r.unit),
  derivation: String(r.derivation),
  derivationNote: (r.derivation_note as string | null) ?? null,
  sourceUrl: String(r.source_url),
  verificationTier: String(r.verification_tier),
  status: String(r.status),
  statusReason: (r.status_reason as string | null) ?? null,
  createdAt: new Date(r.created_at as Date).toISOString(),
});

export async function listStats(db: Db, opts: { status: StatStatus; page: number }): Promise<{ items: PendingStat[]; total: number; pageSize: number }> {
  const q = () => db("official_market_stats").where({ status: opts.status });
  const [rows, count] = await allQueries(db, [
    () => q().orderBy([{ column: "created_at", order: "desc" }, { column: "id", order: "asc" }]).limit(PAGE_SIZE).offset((Math.max(1, opts.page) - 1) * PAGE_SIZE),
    () => q().count<{ n: string }[]>({ n: "*" }),
  ] as const);
  return { items: rows.map(toView), total: Number(count[0]!.n), pageSize: PAGE_SIZE };
}

export async function statusCounts(db: Db): Promise<Record<StatStatus, number>> {
  const rows = (await db("official_market_stats").select("status").count({ n: "*" }).groupBy("status")) as Array<{ status: string; n: string }>;
  const out = { pending: 0, active: 0, superseded: 0, rejected: 0, retired: 0 };
  for (const r of rows) out[r.status as keyof typeof out] = Number(r.n);
  return out;
}

/**
 * Approve a pending row — or a `superseded` one, which is how a series switches to another source after its active row was
 * retired (super_admin). It becomes `active`, unless the active row of the same series keeps its place (it
 * outranks the newcomer, or has the same rank: official_pdf = official_api, the first one active stays) — then it is
 * stored `superseded`. A lower-ranked active row of the series becomes `superseded`. Every change goes to
 * `status_history`; the series is locked for the transaction (`lockSeries`).
 */
export async function approveStat(db: Knex, id: number, actorUserId: number): Promise<{ status: "active" | "superseded"; supersededCount: number }> {
  return db.transaction(async (trx) => {
    const first = await trx("official_market_stats").where({ id }).first();
    if (!first) throw new OfficialStatsError("not_found");
    await lockSeries(trx, first);
    const row = await trx("official_market_stats").where({ id }).forUpdate().first();
    if (row.status !== "pending" && row.status !== "superseded") throw new OfficialStatsError("not_pending");
    const from = row.status as "pending" | "superseded";
    const series = Object.fromEntries(SERIES_KEY.map((f) => [f, row[f]]));
    const rivals = (await trx("official_market_stats").where({ status: "active" }).where(series).whereNot({ id }).select("id", "source_kind")) as Array<{ id: number; source_kind: SourceKind }>;
    const blocked = rivals.some((r) => keepsPlace(r.source_kind, row.source_kind));
    const lower = blocked ? [] : rivals.filter((r) => outranks(row.source_kind, r.source_kind)).map((r) => Number(r.id));
    const status = blocked ? "superseded" : "active";
    const reason = blocked ? "An active row of the same or higher precedence covers this metric and period." : null;
    // Lower rows first, so the partial unique index never sees two active rows.
    if (lower.length) {
      const why = `Superseded by row ${id} (${row.source_kind}).`;
      await trx("official_market_stats").whereIn("id", lower).update({ status: "superseded", status_reason: why });
      for (const lowerId of lower) {
        await recordStatusChange(trx, { entityType: "official_stat", entityId: lowerId, from: "active", to: "superseded", actorUserId, reason: why });
      }
    }
    await trx("official_market_stats").where({ id }).update({ status, approved_by: actorUserId, approved_at: trx.fn.now(), status_reason: reason });
    if (from !== status) await recordStatusChange(trx, { entityType: "official_stat", entityId: id, from, to: status, actorUserId, reason: reason ?? "approved" });
    await recordAudit(trx, { actorUserId, action: "official_stats_approved", entityType: "official_stat", entityId: id, before: { status: from }, after: { status, superseded: lower.length, superseded_ids: lower } });
    return { status, supersededCount: lower.length };
  });
}

export async function rejectStat(db: Knex, id: number, actorUserId: number, reason: string): Promise<void> {
  const why = reason.trim();
  if (!why) throw new OfficialStatsError("reason_required");
  await db.transaction(async (trx) => {
    const row = await trx("official_market_stats").where({ id }).forUpdate().first("status");
    if (!row) throw new OfficialStatsError("not_found");
    if (row.status !== "pending") throw new OfficialStatsError("not_pending");
    await trx("official_market_stats").where({ id }).update({ status: "rejected", status_reason: why, approved_by: actorUserId, approved_at: trx.fn.now() });
    await recordStatusChange(trx, { entityType: "official_stat", entityId: id, from: "pending", to: "rejected", actorUserId, reason: why });
    await recordAudit(trx, { actorUserId, action: "official_stats_rejected", entityType: "official_stat", entityId: id, before: { status: "pending" }, after: { status: "rejected" }, reason: why });
  });
}

/**
 * Retire an ACTIVE row that turned out wrong (super_admin, reason required, audited). Reject stays pending-only. Nothing is
 * re-activated automatically: the corrected value is imported again (a retired row takes new content and becomes pending)
 * or another row of the series is approved.
 */
export async function retireStat(db: Knex, id: number, actorUserId: number, reason: string): Promise<void> {
  const why = reason.trim();
  if (!why) throw new OfficialStatsError("reason_required");
  await db.transaction(async (trx) => {
    const first = await trx("official_market_stats").where({ id }).first();
    if (!first) throw new OfficialStatsError("not_found");
    await lockSeries(trx, first);
    const row = await trx("official_market_stats").where({ id }).forUpdate().first("status", "value");
    if (row.status !== "active") throw new OfficialStatsError("not_active");
    await trx("official_market_stats").where({ id }).update({ status: "retired", status_reason: why });
    await recordStatusChange(trx, { entityType: "official_stat", entityId: id, from: "active", to: "retired", actorUserId, reason: why });
    await recordAudit(trx, { actorUserId, action: "official_stats_retired", entityType: "official_stat", entityId: id, before: { status: "active", value: row.value === null ? null : String(row.value) }, after: { status: "retired" }, reason: why });
  });
}

export const FREQUENCY_DAYS: Record<string, number> = { daily: 1, weekly: 7, monthly: 31, quarterly: 92, yearly: 366 };
export const STALE_GRACE_DAYS = 15;

export interface SourceView {
  sourceCode: string;
  publisher: string;
  countryCode: string;
  dataset: string;
  frequency: string;
  status: string;
  expectedLagDays: number;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastDataAt: string | null;
  stale: boolean;
  staleAfterDays: number;
}

/**
 * Registry with its state. A source with status `active` is **stale** when the newest period it has data for ended more than
 * `frequency interval + expected_lag_days + 15` days ago: the next period ends one interval later and is published
 * `expected_lag_days` after that (the interval is added so a healthy monthly source is not stale between two
 * publications). It is measured from the data's own `period_end` (rejected and retired rows excluded), not from when a row
 * was imported, so re-importing old data does not make a silent source look fresh. With no rows ever, from the day the
 * source was registered.
 */
export async function listSources(db: Db, now = new Date()): Promise<SourceView[]> {
  const sources = await db("official_sources").orderBy("source_code");
  const latest = (await db("official_market_stats").select("source_code").max({ at: "period_end" }).whereNotIn("status", ["rejected", "retired"]).groupBy("source_code")) as Array<{ source_code: string; at: string }>;
  const lastData = new Map(latest.map((l) => [l.source_code, `${d(l.at)}T00:00:00Z`]));
  return sources.map((s) => {
    const staleAfterDays = (FREQUENCY_DAYS[s.frequency] ?? 31) + Number(s.expected_lag_days) + STALE_GRACE_DAYS;
    const since = lastData.get(s.source_code) ?? s.created_at;
    const stale = s.status === "active" && (now.getTime() - new Date(since).getTime()) / 86_400_000 > staleAfterDays;
    return {
      sourceCode: s.source_code,
      publisher: s.publisher,
      countryCode: s.country_code,
      dataset: s.dataset,
      frequency: s.frequency,
      status: s.status,
      expectedLagDays: Number(s.expected_lag_days),
      lastCheckedAt: s.last_checked_at ? new Date(s.last_checked_at).toISOString() : null,
      lastSuccessAt: s.last_success_at ? new Date(s.last_success_at).toISOString() : null,
      lastError: s.last_error,
      lastDataAt: lastData.get(s.source_code) ? new Date(lastData.get(s.source_code)!).toISOString() : null,
      stale,
      staleAfterDays,
    };
  });
}
