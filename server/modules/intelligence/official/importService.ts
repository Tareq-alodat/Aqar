import type { Knex } from "knex";
import { recordAudit, recordStatusChange } from "../../../kernel";
import { parseCsv } from "./csv";
import { keepsPlace, SERIES_KEY, type SourceKind } from "./precedence";
import { d } from "./reviewService";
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
/**
 * Where a row came from, not what it says. A series file (a CBJ workbook, a DoS table) repeats the whole history every month
 * with a new file date: an approved row whose figures are unchanged is left as it is (with the provenance it was approved
 * with), never refused, so the new months of the file still go in.
 */
const PROVENANCE_FIELDS = new Set<string>(["publisher", "source_url", "verification_note", "published_at"]);

const issueText = (error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string =>
  error.issues.map((i) => `${i.path.length ? String(i.path[0]) + ": " : ""}${i.message}`).join("; ");

/**
 * Validates the header and every row; nothing is written. Returns the valid rows with their file line (the header is line 1).
 * With `knownSources` (the registered `official_sources.source_code`s), a row naming an unregistered source is invalid.
 */
export function validateStatsCsv(csv: string, knownSources?: ReadonlySet<string>): { rows: Array<{ line: number; row: StatsRow }>; report: ImportReport } {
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
    if (knownSources && !knownSources.has(parsed.data.source_code)) return void report.invalid.push({ line, reason: `source_code: ${parsed.data.source_code} is not a registered source (load the registry first)` });
    const key = KEY_FIELDS.map((f) => String(parsed.data[f])).join("\u0001");
    const dup = seen.get(key);
    if (dup !== undefined) return void report.invalid.push({ line, reason: `duplicate of line ${dup} (same unique key)` });
    seen.set(key, line);
    rows.push({ line, row: parsed.data });
  });
  return { rows, report };
}

/** The registered source codes (the importer refuses any other; the FK is the backstop). */
export async function registeredSources(db: Db): Promise<Set<string>> {
  return new Set((await db("official_sources").pluck("source_code")) as string[]);
}

/** Equal content? DATE columns are "YYYY-MM-DD" strings (knexfile type parser); a Date is read from its local parts (`d`). */
const same = (a: unknown, b: unknown): boolean => {
  const norm = (v: unknown) => (v === null || v === undefined ? null : v instanceof Date ? d(v) : typeof v === "number" || /^-?\d+(\.\d+)?$/.test(String(v)) ? Number(v) : String(v));
  return norm(a) === norm(b);
};

/** An ACTIVE row of the same series that keeps its place against this one (same or higher precedence), if any. */
async function activeKeepsPlace(db: Db, row: StatsRow): Promise<boolean> {
  const rivals = (await db("official_market_stats")
    .where({ status: "active" })
    .where(Object.fromEntries(SERIES_KEY.map((f) => [f, row[f]])))
    .pluck("source_kind")) as SourceKind[];
  return rivals.some((k) => keepsPlace(k, row.source_kind));
}

/**
 * Writes already-validated rows, idempotently on the unique key. New rows are `pending` (never active: only a super_admin
 * approval activates). Existing `pending` / `rejected` / `retired` rows with different content are updated and become
 * `pending` again (that is how a retired value is corrected); `active` / `superseded` rows with different figures are
 * refused (retire the active row first), and those that differ only in provenance (`PROVENANCE_FIELDS`) are unchanged. Every status a row gets or changes is written to `status_history`.
 */
export async function writeStatsRows(db: Db, rows: Array<{ line: number; row: StatsRow }>, report: ImportReport, fileId: number | null = null, actorUserId: number | null = null): Promise<void> {
  for (const { line, row } of rows) {
    const where = Object.fromEntries(KEY_FIELDS.map((f) => [f, row[f]]));
    const existing = await db("official_market_stats").where(where).first();
    const content = Object.fromEntries(CONTENT_FIELDS.map((f) => [f, row[f]]));
    if (!existing) {
      const superseded = await activeKeepsPlace(db, row);
      const status = superseded ? "superseded" : "pending";
      const reason = superseded ? "An active row of the same or higher precedence covers this metric and period." : null;
      const [inserted] = (await db("official_market_stats")
        .insert({ ...where, ...content, collected_at: row.collected_at ?? db.fn.now(), status, status_reason: reason, source_file_id: fileId })
        .returning("id")) as Array<{ id: number }>;
      await recordStatusChange(db, { entityType: "official_stat", entityId: Number(inserted!.id), from: null, to: status, actorUserId, reason: reason ?? "imported" });
      if (superseded) report.superseded++;
      else report.inserted++;
      continue;
    }
    if (CONTENT_FIELDS.every((f) => same(existing[f], row[f]))) {
      report.unchanged++;
      continue;
    }
    if ((existing.status === "active" || existing.status === "superseded") && CONTENT_FIELDS.every((f) => PROVENANCE_FIELDS.has(f) || same(existing[f], row[f]))) {
      report.unchanged++;
      continue;
    }
    if (existing.status === "active" || existing.status === "superseded") {
      const hint = existing.status === "active" ? "retire it first (back office, with a reason)" : "it is superseded; approve or retire the active row of the series instead";
      report.invalid.push({ line, reason: `already ${existing.status} with different content; ${hint}` });
      continue;
    }
    await db("official_market_stats")
      .where({ id: existing.id })
      .update({ ...content, collected_at: row.collected_at ?? db.fn.now(), status: "pending", status_reason: null, approved_by: null, approved_at: null, source_file_id: fileId ?? existing.source_file_id });
    if (existing.status !== "pending") {
      await recordStatusChange(db, { entityType: "official_stat", entityId: Number(existing.id), from: existing.status, to: "pending", actorUserId, reason: "re-imported with new content" });
    }
    report.updated++;
  }
}

/** Import a CSV of statistics (CLI and the super_admin upload share this). All valid rows are written in one transaction. */
export async function importStatsCsv(db: Knex, csv: string, opts: { actorUserId: number | null; origin: string }): Promise<ImportReport> {
  const { rows, report } = validateStatsCsv(csv, await registeredSources(db));
  await db.transaction(async (trx) => {
    await writeStatsRows(trx, rows, report, null, opts.actorUserId);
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
