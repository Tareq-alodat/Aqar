import type { Knex } from "knex";
import { allQueries, recordAudit } from "../../../kernel";
import { outranks, SERIES_KEY, type SourceKind } from "./precedence";

type Db = Knex | Knex.Transaction;

export class OfficialStatsError extends Error {
  constructor(
    readonly code: "not_found" | "not_pending" | "reason_required",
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
  createdAt: string;
}

const PAGE_SIZE = 50;
const d = (v: Date | string | null): string | null => (v === null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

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
  createdAt: new Date(r.created_at as Date).toISOString(),
});

export async function listStats(db: Db, opts: { status: "pending" | "active" | "superseded" | "rejected"; page: number }): Promise<{ items: PendingStat[]; total: number; pageSize: number }> {
  const q = () => db("official_market_stats").where({ status: opts.status });
  const [rows, count] = await allQueries(db, [
    () => q().orderBy([{ column: "created_at", order: "desc" }, { column: "id", order: "asc" }]).limit(PAGE_SIZE).offset((Math.max(1, opts.page) - 1) * PAGE_SIZE),
    () => q().count<{ n: string }[]>({ n: "*" }),
  ] as const);
  return { items: rows.map(toView), total: Number(count[0]!.n), pageSize: PAGE_SIZE };
}

export async function statusCounts(db: Db): Promise<Record<"pending" | "active" | "superseded" | "rejected", number>> {
  const rows = (await db("official_market_stats").select("status").count({ n: "*" }).groupBy("status")) as Array<{ status: string; n: string }>;
  const out = { pending: 0, active: 0, superseded: 0, rejected: 0 };
  for (const r of rows) out[r.status as keyof typeof out] = Number(r.n);
  return out;
}

/**
 * Approve a pending row (super_admin). It becomes `active`, unless a higher-precedence active row already covers the same
 * metric and period (then it is stored `superseded`); lower-precedence active rows of the series become `superseded`.
 */
export async function approveStat(db: Knex, id: number, actorUserId: number): Promise<{ status: "active" | "superseded"; supersededCount: number }> {
  return db.transaction(async (trx) => {
    const row = await trx("official_market_stats").where({ id }).forUpdate().first();
    if (!row) throw new OfficialStatsError("not_found");
    if (row.status !== "pending") throw new OfficialStatsError("not_pending");
    const series = Object.fromEntries(SERIES_KEY.map((f) => [f, row[f]]));
    const rivals = (await trx("official_market_stats").where({ status: "active" }).where(series).whereNot({ id }).select("id", "source_kind")) as Array<{ id: number; source_kind: SourceKind }>;
    const blocked = rivals.some((r) => outranks(r.source_kind, row.source_kind));
    const lower = rivals.filter((r) => outranks(row.source_kind, r.source_kind)).map((r) => r.id);
    const status = blocked ? "superseded" : "active";
    await trx("official_market_stats").where({ id }).update({
      status,
      approved_by: actorUserId,
      approved_at: trx.fn.now(),
      status_reason: blocked ? "A higher-precedence active row covers this metric and period." : null,
    });
    if (lower.length) {
      await trx("official_market_stats").whereIn("id", lower).update({ status: "superseded", status_reason: `Superseded by row ${id} (${row.source_kind}).` });
    }
    await recordAudit(trx, { actorUserId, action: "official_stats_approved", entityType: "official_stat", entityId: id, before: { status: "pending" }, after: { status, superseded: lower.length } });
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
    await recordAudit(trx, { actorUserId, action: "official_stats_rejected", entityType: "official_stat", entityId: id, before: { status: "pending" }, after: { status: "rejected" }, reason: why });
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
 * Registry with its state. A source with status `active` is **stale** when no new row has arrived for
 * `frequency interval + expected_lag_days + 15` days (the interval is added so a healthy monthly source is not stale
 * between two publications); with no rows ever, from the day the source was registered.
 */
export async function listSources(db: Db, now = new Date()): Promise<SourceView[]> {
  const sources = await db("official_sources").orderBy("source_code");
  const latest = (await db("official_market_stats").select("source_code").max({ at: "created_at" }).whereNot({ status: "rejected" }).groupBy("source_code")) as Array<{ source_code: string; at: Date }>;
  const lastData = new Map(latest.map((l) => [l.source_code, l.at]));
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
