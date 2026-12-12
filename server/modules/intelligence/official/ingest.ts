import { createHash } from "node:crypto";
import type { Knex } from "knex";
import { notify, recordAudit, type PrivateStorage } from "../../../kernel";
import { writeStatsRows, validateStatsCsv, type ImportReport } from "./importService";

/**
 * Scheduled ingestion of official statistics (SPEC §40.15). Behind the env flag `OFFICIAL_STATS_INGEST` (off by default).
 * Every fetched row is stored `pending` until a super_admin approves it. A failed fetch, an unparsable table or any invalid
 * row records `last_error`, tells the super_admins in the app, and writes **nothing** (no partial data, no file).
 */

export interface FetchedFile { url: string; bytes: Buffer; extension: string }
export interface FetchResult {
  /** CSV-shaped records (all columns of the statistics template, as strings), validated by the same schema as an upload. */
  records: Record<string, string>[];
  /** The original files (kept privately with their hash). */
  files: FetchedFile[];
}
export interface HttpClient {
  get(url: string): Promise<{ status: number; bytes: Buffer; text(): string }>;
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

export interface IngestOutcome {
  sourceCode: string;
  result: "skipped" | "no_new_data" | "ingested" | "failed";
  report?: ImportReport;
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

/** One source: fetch (with retries), validate everything, then write rows + file in one transaction. */
async function ingestSource(deps: IngestDeps, fetcher: Fetcher, now: Date): Promise<IngestOutcome> {
  const { db, storage } = deps;
  const known = new Set((await db("official_source_files").where({ source_code: fetcher.sourceCode }).pluck("sha256")) as string[]);
  let fetched: FetchResult;
  try {
    fetched = await withRetries(deps.attempts ?? 3, deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), () => fetcher.fetch({ http: deps.http, now, knownHashes: known }));
  } catch (error) {
    throw new IngestFailure(`fetch failed: ${(error as Error).message}`);
  }
  // Nothing new: no file, or only files already stored (their hash is known).
  if (fetched.files.every((f) => known.has(sha256(f.bytes))) && fetched.records.length === 0) return { sourceCode: fetcher.sourceCode, result: "no_new_data" };
  if (fetched.records.length === 0) throw new IngestFailure("the fetch returned no rows");

  // Validate every row before anything is written; one bad row fails the whole fetch.
  const csv = toCsv(fetched.records);
  const { rows, report } = validateStatsCsv(csv);
  if (report.invalid.length > 0) {
    const first = report.invalid.slice(0, 3).map((i) => `line ${i.line}: ${i.reason}`).join(" | ");
    throw new IngestFailure(`${report.invalid.length} invalid row(s) (${first})`);
  }
  for (const { row } of rows) {
    if (row.source_code !== fetcher.sourceCode) throw new IngestFailure(`a row names source ${row.source_code}, not ${fetcher.sourceCode}`);
  }

  const stored: string[] = [];
  try {
    const fileIds: number[] = [];
    await db.transaction(async (trx) => {
      for (const f of fetched.files) {
        const hash = sha256(f.bytes);
        if (known.has(hash)) continue;
        const key = `official/${fetcher.sourceCode.toLowerCase().replace(/[^a-z0-9]+/g, "-")}/${hash}.${f.extension.replace(/[^a-z0-9]/g, "") || "bin"}`;
        await storage.put(key, f.bytes);
        stored.push(key);
        const [id] = (await trx("official_source_files").insert({ source_code: fetcher.sourceCode, url: f.url, sha256: hash, storage_key: key, size_bytes: f.bytes.length }).returning("id")) as Array<{ id: number }>;
        fileIds.push(Number(id!.id ?? id));
      }
      await writeStatsRows(trx, rows, report, fileIds[0] ?? null);
      if (report.invalid.length > 0) throw new IngestFailure(`${report.invalid.length} row(s) refused: ${report.invalid[0]!.reason}`);
      await trx("official_sources").where({ source_code: fetcher.sourceCode }).update({ last_success_at: trx.fn.now(), last_error: null });
      await recordAudit(trx, {
        actorUserId: null,
        action: "official_stats_imported",
        entityType: "official_stat",
        entityId: null,
        after: { origin: `ingest:${fetcher.sourceCode}`, total: report.total, inserted: report.inserted, updated: report.updated, unchanged: report.unchanged, superseded: report.superseded, invalid: 0 },
      });
    });
    return { sourceCode: fetcher.sourceCode, result: "ingested", report };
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

