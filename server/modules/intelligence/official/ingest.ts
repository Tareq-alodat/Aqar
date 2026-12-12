import { createHash } from "node:crypto";
import type { Knex } from "knex";
import { notify, recordAudit, type PrivateStorage } from "../../../kernel";
import { registeredSources, writeStatsRows, validateStatsCsv, type ImportReport } from "./importService";

/**
 * Scheduled ingestion of official statistics (SPEC §40.15). Behind the env flag `OFFICIAL_STATS_INGEST` (off by default).
 * Every fetched row is stored `pending` until a super_admin approves it.
 *
 * Unit of all-or-nothing = ONE FILE: a file that cannot be downloaded, parsed or validated (an old layout, a second report
 * for a period already in this run, a row the database refuses) is skipped as a whole — none of its rows and not its
 * original are written — and the other files of the run still go in. Skipped files are named in `last_error` (with
 * `last_success_at` also set: a partial run) and the super_admins are told once per distinct message; a skipped file is
 * not stored, so it is tried again on the next run (after a parser fix it goes in). When the listing cannot be fetched, or
 * every new file is skipped, the run fails: `last_error`, a notification, and nothing written.
 */

/**
 * One file a fetcher found. Each file carries its own rows (so every row records the file it came from) or the reason it
 * could not be read; a bad file is skipped on its own and never blocks the other files of the run.
 */
export interface FetchedFile {
  url: string;
  bytes: Buffer;
  extension: string;
  /** CSV-shaped records (all columns of the statistics template, as strings), validated by the same schema as an upload. */
  records?: Record<string, string>[];
  /** Set when the file could not be downloaded or parsed: the file is skipped (not stored), and retried on the next run. */
  error?: string;
}
export interface FetchResult {
  /** The NEW files (the fetcher leaves out files whose hash is already stored). */
  files: FetchedFile[];
}
export interface HttpResponse {
  status: number;
  bytes: Buffer;
  text(): string;
  /** A response header, lower-case name; null when absent. */
  header?(name: string): string | null;
}
export interface HttpClient {
  get(url: string): Promise<HttpResponse>;
  /** A POST with a body (the DoS PxWeb API answers data queries only to POST); same timeout and size cap as `get`. */
  post?(url: string, body: string, contentType: string): Promise<HttpResponse>;
}
export interface Fetcher {
  sourceCode: string;
  fetch(ctx: { http: HttpClient; now: Date; knownHashes: ReadonlySet<string> }): Promise<FetchResult>;
}

export interface IngestDeps {
  db: Knex;
  storage: PrivateStorage;
  http: HttpClient;
  fetchers: readonly Fetcher[];
  /** Ids of the active super_admins to tell about a failure. */
  superAdminIds: () => Promise<number[]>;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  /** Attempts per source (default 3, waits 1 s, 2 s between). */
  attempts?: number;
  /** Ignore the once-a-day claim (tests, manual run). */
  force?: boolean;
  log?: (m: string) => void;
}

export interface SkippedFile { url: string; reason: string }
export interface IngestOutcome {
  sourceCode: string;
  result: "skipped" | "no_new_data" | "ingested" | "failed";
  report?: ImportReport;
  /** Files of an otherwise successful run that were skipped, with the reason. */
  skippedFiles?: SkippedFile[];
  error?: string;
}

export const FAILED_KIND = "official_stats_fetch_failed";

export class IngestFailure extends Error {}

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

async function withRetries<T>(attempts: number, sleep: (ms: number) => Promise<void>, fn: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (error) {
      last = error;
      if (i < attempts - 1) await sleep(1000 * 2 ** i);
    }
  }
  throw last;
}

const KEY_FIELDS = ["country_code", "source_code", "metric_code", "geography", "property_type", "period_type", "period_start", "period_end", "source_kind"] as const;
const emptyReport = (): ImportReport => ({ total: 0, inserted: 0, updated: 0, unchanged: 0, superseded: 0, invalid: [] });
const addReport = (into: ImportReport, r: ImportReport): void => {
  into.total += r.total;
  into.inserted += r.inserted;
  into.updated += r.updated;
  into.unchanged += r.unchanged;
  into.superseded += r.superseded;
};
const skippedSummary = (skipped: readonly SkippedFile[]): string =>
  `${skipped.length} file(s) skipped: ${skipped.slice(0, 3).map((s) => `${s.url} (${s.reason})`).join(" | ")}`.slice(0, 500);

class FileRefused extends Error {}

/** One source: fetch (with retries), check every new file on its own, then write the good files (rows + original) in one transaction. */
async function ingestSource(deps: IngestDeps, fetcher: Fetcher, now: Date): Promise<IngestOutcome> {
  const { db, storage } = deps;
  const known = new Set((await db("official_source_files").where({ source_code: fetcher.sourceCode }).pluck("sha256")) as string[]);
  let fetched: FetchResult;
  try {
    fetched = await withRetries(deps.attempts ?? 3, deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), () => fetcher.fetch({ http: deps.http, now, knownHashes: known }));
  } catch (error) {
    throw new IngestFailure(`fetch failed: ${(error as Error).message}`);
  }
  const fresh = fetched.files.filter((f) => f.error !== undefined || !known.has(sha256(f.bytes)));
  if (fresh.length === 0) return { sourceCode: fetcher.sourceCode, result: "no_new_data" };

  // Check each new file on its own: a bad file is skipped, the others continue.
  const sources = await registeredSources(db);
  const skipped: SkippedFile[] = [];
  const good: Array<{ file: FetchedFile; hash: string; rows: ReturnType<typeof validateStatsCsv>["rows"] }> = [];
  const keyOwner = new Map<string, string>();
  for (const file of fresh) {
    if (file.error !== undefined) {
      skipped.push({ url: file.url, reason: file.error });
      continue;
    }
    if (!file.records?.length) {
      skipped.push({ url: file.url, reason: "no rows in the file" });
      continue;
    }
    const { rows, report } = validateStatsCsv(toCsv(file.records), sources);
    if (report.invalid.length > 0) {
      skipped.push({ url: file.url, reason: `${report.invalid.length} invalid row(s): ${report.invalid.slice(0, 2).map((i) => `line ${i.line}: ${i.reason}`).join("; ")}` });
      continue;
    }
    const foreign = rows.find(({ row }) => row.source_code !== fetcher.sourceCode);
    if (foreign) {
      skipped.push({ url: file.url, reason: `a row names source ${foreign.row.source_code}, not ${fetcher.sourceCode}` });
      continue;
    }
    const keys = rows.map(({ row }) => KEY_FIELDS.map((f) => String(row[f])).join("\u0001"));
    const clash = keys.map((k) => keyOwner.get(k)).find((u) => u !== undefined);
    if (clash) {
      skipped.push({ url: file.url, reason: `same period as ${clash}, already taken in this run` });
      continue;
    }
    for (const k of keys) keyOwner.set(k, file.url);
    good.push({ file, hash: sha256(file.bytes), rows });
  }
  if (good.length === 0) throw new IngestFailure(`all ${fresh.length} new file(s) skipped: ${skipped.slice(0, 3).map((s) => `${s.url} (${s.reason})`).join(" | ")}`);

  const adminIds = skipped.length || good.length ? await deps.superAdminIds() : [];
  const stored: string[] = [];
  const report = emptyReport();
  try {
    await db.transaction(async (trx) => {
      let written = 0;
      for (const g of good) {
        let key: string | null = null;
        try {
          // A savepoint per file: a row the database refuses rolls back that file only.
          await trx.transaction(async (sp) => {
            key = `official/${fetcher.sourceCode.toLowerCase().replace(/[^a-z0-9]+/g, "-")}/${g.hash}.${g.file.extension.replace(/[^a-z0-9]/g, "") || "bin"}`;
            await storage.put(key, g.file.bytes);
            stored.push(key);
            const [row] = (await sp("official_source_files").insert({ source_code: fetcher.sourceCode, url: g.file.url, sha256: g.hash, storage_key: key, size_bytes: g.file.bytes.length }).returning("id")) as Array<{ id: number }>;
            const fileReport = emptyReport();
            fileReport.total = g.rows.length;
            await writeStatsRows(sp, g.rows, fileReport, Number(row!.id));
            if (fileReport.invalid.length > 0) throw new FileRefused(`${fileReport.invalid.length} row(s) refused: ${fileReport.invalid[0]!.reason}`);
            addReport(report, fileReport);
          });
          written++;
        } catch (error) {
          if (!(error instanceof FileRefused)) throw error;
          if (key) {
            await storage.remove(key).catch(() => undefined);
            stored.splice(stored.indexOf(key), 1);
          }
          skipped.push({ url: g.file.url, reason: error.message });
        }
      }
      if (written === 0) throw new IngestFailure(`all ${fresh.length} new file(s) skipped: ${skipped.slice(0, 3).map((s) => `${s.url} (${s.reason})`).join(" | ")}`);
      const summary = skipped.length ? skippedSummary(skipped) : null;
      const prev = await trx("official_sources").where({ source_code: fetcher.sourceCode }).first("last_error");
      await trx("official_sources").where({ source_code: fetcher.sourceCode }).update({ last_success_at: trx.fn.now(), last_error: summary });
      if (summary && prev?.last_error !== summary) {
        for (const id of adminIds) await notify(trx, id, FAILED_KIND, null, { sourceCode: fetcher.sourceCode, reason: summary });
      }
      await recordAudit(trx, {
        actorUserId: null,
        action: "official_stats_imported",
        entityType: "official_stat",
        entityId: null,
        after: { origin: `ingest:${fetcher.sourceCode}`, files: written, skipped_files: skipped.length, total: report.total, inserted: report.inserted, updated: report.updated, unchanged: report.unchanged, superseded: report.superseded, invalid: 0 },
      });
    });
    return { sourceCode: fetcher.sourceCode, result: "ingested", report, skippedFiles: skipped };
  } catch (error) {
    for (const key of stored) await storage.remove(key).catch(() => undefined);
    throw error instanceof IngestFailure ? error : new IngestFailure((error as Error).message);
  }
}

function toCsv(records: Record<string, string>[]): string {
  const cols = Object.keys(records[0]!);
  const q = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [cols.join(","), ...records.map((r) => cols.map((c) => q(r[c] ?? "")).join(","))].join("\n");
}

/** Record a failure and tell the super_admins once per distinct error. */
async function recordFailure(deps: IngestDeps, sourceCode: string, message: string): Promise<void> {
  const { db } = deps;
  const ids = await deps.superAdminIds();
  await db.transaction(async (trx) => {
    const prev = await trx("official_sources").where({ source_code: sourceCode }).first("last_error");
    await trx("official_sources").where({ source_code: sourceCode }).update({ last_error: message });
    if (prev?.last_error === message) return;
    for (const id of ids) await notify(trx, id, FAILED_KIND, null, { sourceCode, reason: message });
    await recordAudit(trx, { actorUserId: null, action: "official_stats_fetch_failed", entityType: "official_stat", entityId: null, after: { source: sourceCode }, reason: message });
  });
}

/** The daily run: for each active source with a fetcher, claim it once per day, fetch, store or record the failure. */
export async function runOfficialIngest(deps: IngestDeps): Promise<IngestOutcome[]> {
  const now = (deps.now ?? (() => new Date()))();
  const out: IngestOutcome[] = [];
  for (const fetcher of deps.fetchers) {
    const source = await deps.db("official_sources").where({ source_code: fetcher.sourceCode }).first("status");
    if (!source || source.status !== "active") {
      out.push({ sourceCode: fetcher.sourceCode, result: "skipped" });
      continue;
    }
    // Atomic claim: another instance (or an earlier run today) wins; the loser skips.
    const claimed = await deps
      .db("official_sources")
      .where({ source_code: fetcher.sourceCode })
      .modify((q) => {
        if (!deps.force) q.where((w) => w.whereNull("last_checked_at").orWhereRaw("last_checked_at < now() - interval '20 hours'"));
      })
      .update({ last_checked_at: deps.db.fn.now() });
    if (claimed === 0) {
      out.push({ sourceCode: fetcher.sourceCode, result: "skipped" });
      continue;
    }
    try {
      out.push(await ingestSource(deps, fetcher, now));
    } catch (error) {
      const message = (error as Error).message.slice(0, 500);
      await recordFailure(deps, fetcher.sourceCode, message);
      deps.log?.(`Official stats ingest failed for ${fetcher.sourceCode}: ${message}`);
      out.push({ sourceCode: fetcher.sourceCode, result: "failed", error: message });
    }
  }
  return out;
}

export function startOfficialIngestScheduler(deps: Omit<IngestDeps, "force">, opts: { intervalMs?: number; firstDelayMs?: number } = {}): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runOfficialIngest(deps);
      const done = r.filter((x) => x.result === "ingested" || x.result === "failed");
      if (done.length) deps.log?.(`Official stats ingest: ${done.map((x) => `${x.sourceCode} ${x.result}`).join(", ")}`);
    } catch (error) {
      deps.log?.(`Official stats ingest crashed: ${(error as Error).message}`);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => void tick(), opts.firstDelayMs ?? 120_000);
  const every = setInterval(() => void tick(), opts.intervalMs ?? 6 * 3600_000);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}

