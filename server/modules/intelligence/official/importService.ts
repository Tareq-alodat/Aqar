import type { Knex } from "knex";
import { recordAudit } from "../../../kernel";
import { parseCsv } from "./csv";
import { outranks, SERIES_KEY, type SourceKind } from "./precedence";
import { REGISTRY_COLUMNS, registryRowSchema, statsRowSchema, STATS_COLUMNS, type StatsRow } from "./schema";

type Db = Knex | Knex.Transaction;

export interface InvalidRow { line: number; reason: string }
export interface ImportReport {
  total: number;
  inserted: number;
  updated: number;
  unchanged: number;
  /** Rows stored as `superseded` because a higher-precedence active row already covers the same metric and period. */
  superseded: number;
  invalid: InvalidRow[];
}
const emptyReport = (): ImportReport => ({ total: 0, inserted: 0, updated: 0, unchanged: 0, superseded: 0, invalid: [] });

const KEY_FIELDS = ["country_code", "source_code", "metric_code", "geography", "property_type", "period_type", "period_start", "period_end", "source_kind"] as const;
const CONTENT_FIELDS = ["publisher", "source_url", "metric_ar", "metric_en", "geography_level", "value", "unit", "change_pct", "change_vs", "derivation", "derivation_note", "verification_tier", "verification_note", "published_at"] as const;

const issueText = (error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string =>
  error.issues.map((i) => `${i.path.length ? String(i.path[0]) + ": " : ""}${i.message}`).join("; ");

/** Validates the header and every row; nothing is written. Returns the valid rows with their file line (the header is line 1). */
export function validateStatsCsv(csv: string): { rows: Array<{ line: number; row: StatsRow }>; report: ImportReport } {
  const report = emptyReport();
  const records = parseCsv(csv);
  report.total = records.length;
  const rows: Array<{ line: number; row: StatsRow }> = [];
  const first = records[0];
  if (first) {
    const missing = STATS_COLUMNS.filter((c) => !(c in first));
    if (missing.length) {
      report.invalid.push({ line: 1, reason: `missing columns: ${missing.join(", ")}` });
      return { rows, report };
    }
  }
  const seen = new Map<string, number>();
  records.forEach((rec, i) => {
    const line = i + 2;
    const parsed = statsRowSchema.safeParse(rec);
    if (!parsed.success) return void report.invalid.push({ line, reason: issueText(parsed.error) });
    const key = KEY_FIELDS.map((f) => String(parsed.data[f])).join("\u0001");
    const dup = seen.get(key);
    if (dup !== undefined) return void report.invalid.push({ line, reason: `duplicate of line ${dup} (same unique key)` });
    seen.set(key, line);
    rows.push({ line, row: parsed.data });
  });
  return { rows, report };
}

const same = (a: unknown, b: unknown): boolean => {
  const norm = (v: unknown) => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === "number" || /^-?\d+(\.\d+)?$/.test(String(v)) ? Number(v) : String(v));
  return norm(a) === norm(b);
};

/** A higher-precedence ACTIVE row for the same metric and period, if any. */
async function higherActive(db: Db, row: StatsRow): Promise<boolean> {
  const rivals = (await db("official_market_stats")
    .where({ status: "active" })
    .where(Object.fromEntries(SERIES_KEY.map((f) => [f, row[f]])))
    .pluck("source_kind")) as SourceKind[];
  return rivals.some((k) => outranks(k, row.source_kind));
}

/**
 * Writes already-validated rows, idempotently on the unique key. New rows are `pending` (never active: only a super_admin
 * approval activates). Existing `pending` / `rejected` rows with different content are updated and become `pending` again;
 * `active` / `superseded` rows with different content are refused (reject or retire them first).
 */
export async function writeStatsRows(db: Db, rows: Array<{ line: number; row: StatsRow }>, report: ImportReport, fileId: number | null = null): Promise<void> {
  for (const { line, row } of rows) {
    const where = Object.fromEntries(KEY_FIELDS.map((f) => [f, row[f]]));
    const existing = await db("official_market_stats").where(where).first();
    const content = Object.fromEntries(CONTENT_FIELDS.map((f) => [f, row[f]]));
    if (!existing) {
      const superseded = await higherActive(db, row);
      await db("official_market_stats").insert({
        ...where,
        ...content,
        collected_at: row.collected_at ?? db.fn.now(),
        status: superseded ? "superseded" : "pending",
        status_reason: superseded ? "A higher-precedence active row covers this metric and period." : null,
        source_file_id: fileId,
      });
      if (superseded) report.superseded++;
      else report.inserted++;
      continue;
    }
    if (CONTENT_FIELDS.every((f) => same(existing[f], row[f]))) {
      report.unchanged++;
      continue;
    }
    if (existing.status === "active" || existing.status === "superseded") {
      report.invalid.push({ line, reason: `already ${existing.status} with different content; reject it first` });
      continue;
    }
    await db("official_market_stats")
      .where({ id: existing.id })
      .update({ ...content, collected_at: row.collected_at ?? db.fn.now(), status: "pending", status_reason: null, approved_by: null, approved_at: null, source_file_id: fileId ?? existing.source_file_id });
    report.updated++;
  }
}

/** Import a CSV of statistics (CLI and the super_admin upload share this). All valid rows are written in one transaction. */
export async function importStatsCsv(db: Knex, csv: string, opts: { actorUserId: number | null; origin: string }): Promise<ImportReport> {
  const { rows, report } = validateStatsCsv(csv);
  await db.transaction(async (trx) => {
    await writeStatsRows(trx, rows, report);
    await recordAudit(trx, {
      actorUserId: opts.actorUserId,
      action: "official_stats_imported",
      entityType: "official_stat",
      entityId: null,
      after: { origin: opts.origin, total: report.total, inserted: report.inserted, updated: report.updated, unchanged: report.unchanged, superseded: report.superseded, invalid: report.invalid.length },
    });
  });
  return report;
}

/** Load a source registry CSV as is (insert or update by `source_code`). Ingestion state is kept on update. */
export async function importRegistryCsv(db: Knex, csv: string): Promise<{ total: number; inserted: number; updated: number; invalid: InvalidRow[] }> {
  const records = parseCsv(csv);
  const out = { total: records.length, inserted: 0, updated: 0, invalid: [] as InvalidRow[] };
  const first = records[0];
  if (first) {
    const missing = REGISTRY_COLUMNS.filter((c) => !(c in first));
    if (missing.length) return { ...out, invalid: [{ line: 1, reason: `missing columns: ${missing.join(", ")}` }] };
  }
  await db.transaction(async (trx) => {
    for (const [i, rec] of records.entries()) {
      const parsed = registryRowSchema.safeParse(rec);
      if (!parsed.success) {
        out.invalid.push({ line: i + 2, reason: issueText(parsed.error) });
        continue;
      }
      const r = parsed.data;
      const exists = await trx("official_sources").where({ source_code: r.source_code }).first("source_code");
      if (exists) {
        await trx("official_sources").where({ source_code: r.source_code }).update({ ...r, updated_at: trx.fn.now() });
        out.updated++;
      } else {
        await trx("official_sources").insert(r);
        out.inserted++;
      }
    }
  });
  return out;
}
