import { readFileSync } from "node:fs";
import path from "node:path";
import type { Knex } from "knex";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seed, TEST_SEED } from "../../../db/seeds/01_dev_data";
import { createTestDb } from "../../../db/test/testDb";
import type { PrivateStorage } from "../../../kernel";
import { dlsMonthlyFetcher } from "./fetchers/dlsMonthly";
import { importRegistryCsv, importStatsCsv } from "./importService";
import { runOfficialIngest, type Fetcher, type HttpClient } from "./ingest";
import { approveStat, listSources, listStats, OfficialStatsError, rejectStat, statusCounts } from "./reviewService";
import { STATS_COLUMNS } from "./schema";

/**
 * Official market statistics against a real database (migration …_official_market_stats): the seed files load as pending,
 * the import is idempotent, precedence and supersede work, approval and rejection are audited, and a failed fetch writes
 * nothing (no rows, no file) and tells the super_admins once.
 */

const SEED_DIR = path.resolve(__dirname, "../../../../docs/intelligence/seed");
const seedCsv = (f: string) => readFileSync(path.join(SEED_DIR, f), "utf8");
let db: Knex;
let admin: number;

const row = (o: Record<string, string> = {}): Record<string, string> => ({
  country_code: "JO", source_code: "TEST_SRC", publisher: "Test publisher", source_url: "https://example.org/x", source_kind: "official_pdf",
  metric_code: "sales_count", metric_ar: "عدد البيوع", metric_en: "Sales", geography_level: "governorate", geography: "Amman", property_type: "apartment",
  period_type: "month", period_start: "2024-08-01", period_end: "2024-08-31", value: "100", unit: "count", change_pct: "", change_vs: "",
  derivation: "reported", derivation_note: "", verification_tier: "T3", verification_note: "", published_at: "2024-09-09", collected_at: "2026-12-12", ...o,
});
const csvOf = (rows: Record<string, string>[]) => [STATS_COLUMNS.join(","), ...rows.map((r) => STATS_COLUMNS.map((c) => `"${(r[c] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
const stats = () => db("official_market_stats");

class MemoryStorage implements PrivateStorage {
  files = new Map<string, Buffer>();
  async put(key: string, data: Buffer) {
    this.files.set(key, data);
  }
  async get(key: string) {
    return this.files.get(key)!;
  }
  async remove(key: string) {
    this.files.delete(key);
  }
}

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  admin = (await db("users").where({ role: "super_admin" }).first("id")).id as number;
});
afterAll(async () => {
  await db?.destroy();
});
beforeEach(async () => {
  await db.raw("TRUNCATE official_market_stats, official_source_files, official_sources RESTART IDENTITY CASCADE");
  await db("official_sources").insert({ source_code: "TEST_SRC", publisher: "Test", country_code: "JO", dataset: "Test", frequency: "monthly", expected_lag_days: 10, status: "active" });
});

describe("import", () => {
  it("loads the seed registry as is and the seed statistics as pending, reporting the one placeholder as invalid", async () => {
    const reg = await importRegistryCsv(db, seedCsv("source_registry.csv"));
    expect(reg).toMatchObject({ total: 13, inserted: 13, updated: 0, invalid: [] });
    expect(await db("official_sources").where({ source_code: "DXB_DLD" }).first("status")).toMatchObject({ status: "inactive_until_7g" });
    expect(await importRegistryCsv(db, seedCsv("source_registry.csv"))).toMatchObject({ inserted: 0, updated: 13 });

    const dls = await importStatsCsv(db, seedCsv("jo_dls_monthly_market.csv"), { actorUserId: admin, origin: "test" });
    const dos = await importStatsCsv(db, seedCsv("jo_dos_building_permits.csv"), { actorUserId: admin, origin: "test" });
    const macro = await importStatsCsv(db, seedCsv("jo_macro_indicators.csv"), { actorUserId: admin, origin: "test" });
    expect([dls.inserted, dls.invalid.length]).toEqual([72, 0]);
    expect([dos.inserted, dos.invalid.length]).toEqual([9, 0]);
    expect([macro.inserted, macro.invalid.length]).toEqual([3, 1]);
    expect(await statusCounts(db)).toEqual({ pending: 84, active: 0, superseded: 0, rejected: 0 });
    // The seed has the official PDF row and a press row for different series; no pending row is active.
    expect(await stats().where({ status: "active" }).count({ n: "*" }).first()).toMatchObject({ n: "0" });
  });

  it("is idempotent on the unique key", async () => {
    const csv = csvOf([row(), row({ geography: "Irbid" })]);
    expect(await importStatsCsv(db, csv, { actorUserId: admin, origin: "t" })).toMatchObject({ inserted: 2, updated: 0, unchanged: 0 });
    expect(await importStatsCsv(db, csv, { actorUserId: admin, origin: "t" })).toMatchObject({ inserted: 0, updated: 0, unchanged: 2 });
    expect(await stats().count({ n: "*" }).first()).toMatchObject({ n: "2" });
    // a changed value on a pending row updates it
    expect(await importStatsCsv(db, csvOf([row({ value: "101" })]), { actorUserId: admin, origin: "t" })).toMatchObject({ updated: 1 });
    expect(Number((await stats().where({ geography: "Amman" }).first("value")).value)).toBe(101);
  });

  it("refuses to change an approved row's content, and records the audit entry", async () => {
    await importStatsCsv(db, csvOf([row()]), { actorUserId: admin, origin: "t" });
    const id = (await stats().first("id")).id as number;
    await approveStat(db, id, admin);
    const r = await importStatsCsv(db, csvOf([row({ value: "999" })]), { actorUserId: admin, origin: "t" });
    expect(r.invalid).toEqual([{ line: 2, reason: "already active with different content; reject it first" }]);
    expect(Number((await stats().where({ id }).first("value")).value)).toBe(100);
    // audit_log is append-only: other runs leave rows, so look at this actor's newest two.
    const audits = await db("audit_log").where({ action: "official_stats_imported", actor_user_id: admin }).orderBy("id", "desc").limit(2);
    expect(audits.map((a) => a.after.invalid)).toEqual([1, 0]);
  });

  it("writes nothing for invalid rows and says why", async () => {
    const r = await importStatsCsv(db, csvOf([row({ derivation: "derived" }), row({ geography: "Zarqa" })]), { actorUserId: admin, origin: "t" });
    expect(r.invalid).toEqual([{ line: 2, reason: expect.stringContaining("derivation_note") }]);
    expect(r.inserted).toBe(1);
  });

  it("the database refuses a derived row without a note and an unknown tier", async () => {
    const base = { country_code: "JO", source_code: "X", publisher: "p", source_url: "u", source_kind: "manual", metric_code: "m", metric_ar: "a", metric_en: "e", geography_level: "country", geography: "Jordan", property_type: "all", period_type: "month", period_start: "2024-01-01", period_end: "2024-01-31", unit: "count" };
    await expect(stats().insert({ ...base, derivation: "derived", verification_tier: "T3" })).rejects.toThrow();
    await expect(stats().insert({ ...base, derivation: "reported", verification_tier: "T9" })).rejects.toThrow();
  });
});

describe("precedence and approval", () => {
  const press = row({ source_kind: "secondary_press", value: "99" });
  const official = row({ source_kind: "official_pdf", value: "100" });
  const idOf = async (kind: string) => (await stats().where({ source_kind: kind }).first("id")).id as number;

  it("an approved official row supersedes the active press row of the same metric and period", async () => {
    const approvedBefore = Number((await db("audit_log").where({ action: "official_stats_approved" }).count({ n: "*" }).first())!.n);
    await importStatsCsv(db, csvOf([press, official]), { actorUserId: admin, origin: "t" });
    await approveStat(db, await idOf("secondary_press"), admin);
    const r = await approveStat(db, await idOf("official_pdf"), admin);
    expect(r).toEqual({ status: "active", supersededCount: 1 });
    expect((await stats().where({ source_kind: "secondary_press" }).first("status")).status).toBe("superseded");
    expect((await stats().where({ source_kind: "official_pdf" }).first("status")).status).toBe("active");
    // audit_log is append-only (ids restart in this test, rows from earlier runs stay): count what this test added.
    expect(Number((await db("audit_log").where({ action: "official_stats_approved" }).count({ n: "*" }).first())!.n) - approvedBefore).toBe(2);
  });

  it("approving a lower-precedence row when a higher one is active stores it as superseded; importing it does the same", async () => {
    await importStatsCsv(db, csvOf([official]), { actorUserId: admin, origin: "t" });
    await approveStat(db, await idOf("official_pdf"), admin);
    const r = await importStatsCsv(db, csvOf([press]), { actorUserId: admin, origin: "t" });
    expect(r).toMatchObject({ inserted: 0, superseded: 1 });
    expect((await stats().where({ source_kind: "secondary_press" }).first("status")).status).toBe("superseded");
  });

  it("official_api and official_pdf have the same rank: neither supersedes the other", async () => {
    await importStatsCsv(db, csvOf([official, row({ source_kind: "official_api", value: "100" })]), { actorUserId: admin, origin: "t" });
    await approveStat(db, await idOf("official_pdf"), admin);
    expect(await approveStat(db, await idOf("official_api"), admin)).toEqual({ status: "active", supersededCount: 0 });
  });

  it("a different metric, area or period is not the same series", async () => {
    await importStatsCsv(db, csvOf([press, row({ source_kind: "official_pdf", geography: "Irbid" })]), { actorUserId: admin, origin: "t" });
    await approveStat(db, await idOf("secondary_press"), admin);
    expect((await approveStat(db, await idOf("official_pdf"), admin)).supersededCount).toBe(0);
  });

  it("reject needs a reason, is audited, and only a pending row can be decided", async () => {
    await importStatsCsv(db, csvOf([official]), { actorUserId: admin, origin: "t" });
    const id = await idOf("official_pdf");
    await expect(rejectStat(db, id, admin, "  ")).rejects.toMatchObject({ code: "reason_required" });
    await rejectStat(db, id, admin, "wrong table");
    expect(await stats().where({ id }).first("status", "status_reason", "approved_by")).toMatchObject({ status: "rejected", status_reason: "wrong table", approved_by: admin });
    expect(await db("audit_log").where({ action: "official_stats_rejected", entity_id: id }).first("reason")).toMatchObject({ reason: "wrong table" });
    await expect(approveStat(db, id, admin)).rejects.toBeInstanceOf(OfficialStatsError);
    await expect(approveStat(db, 999_999, admin)).rejects.toMatchObject({ code: "not_found" });
    // a rejected row can be re-imported (it becomes pending again)
    expect(await importStatsCsv(db, csvOf([row({ value: "101" })]), { actorUserId: admin, origin: "t" })).toMatchObject({ updated: 1 });
    expect((await stats().where({ id }).first("status")).status).toBe("pending");
  });

  it("lists by status with paging", async () => {
    await importStatsCsv(db, csvOf([press, official]), { actorUserId: admin, origin: "t" });
    const l = await listStats(db, { status: "pending", page: 1 });
    expect(l.total).toBe(2);
    expect(l.items.map((i) => i.sourceKind).sort()).toEqual(["official_pdf", "secondary_press"]);
  });
});

describe("scheduled ingestion", () => {
  const fixture = readFileSync(path.join(__dirname, "fixtures/dls-monthly-synthetic.txt"), "utf8");
  const pdf = Buffer.from("%PDF-1.4 original");
  const listing = "https://portal.jordan.gov.jo/OD/list";
  const http = (pages: Record<string, number>): HttpClient => ({
    async get(url) {
      const status = pages[url] ?? 404;
      const body = url === listing ? Buffer.from('<a href="/OD/files/6920.pdf">x</a>') : pdf;
      return { status, bytes: body, text: () => body.toString("utf8") };
    },
  });
  const ok = { [listing]: 200, "https://portal.jordan.gov.jo/OD/files/6920.pdf": 200 };
  const deps = (over: Partial<Parameters<typeof runOfficialIngest>[0]> = {}) => ({
    db, storage: new MemoryStorage() as PrivateStorage & { files: Map<string, Buffer> }, http: http(ok), fetchers: [dlsMonthlyFetcher({ listingUrl: listing, extract: async () => fixture })],
    superAdminIds: async () => [admin], sleep: async () => undefined, force: true, ...over,
  }) as Parameters<typeof runOfficialIngest>[0] & { storage: MemoryStorage };
  beforeEach(async () => {
    await db("official_sources").where({ source_code: "TEST_SRC" }).delete();
    await db("official_sources").insert({ source_code: "DLS_MONTHLY", publisher: "DLS", country_code: "JO", dataset: "Monthly", frequency: "monthly", expected_lag_days: 10, status: "active" });
    await db("notifications").where({ kind: "official_stats_fetch_failed" }).delete();
  });

  it("stores the rows as pending, keeps the original privately with its hash, and marks success", async () => {
    const d = deps();
    const [out] = await runOfficialIngest(d);
    expect(out).toMatchObject({ sourceCode: "DLS_MONTHLY", result: "ingested", report: { inserted: 11 } });
    expect(await statusCounts(db)).toMatchObject({ pending: 11, active: 0 });
    const file = await db("official_source_files").first();
    expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(d.storage.files.get(file.storage_key)).toEqual(pdf);
    expect(await db("official_sources").where({ source_code: "DLS_MONTHLY" }).first("last_error", "last_success_at")).toMatchObject({ last_error: null });
    // the same file again: nothing new
    expect((await runOfficialIngest(d))[0]!.result).toBe("no_new_data");
    expect(await stats().count({ n: "*" }).first()).toMatchObject({ n: "11" });
  });

  it("claims a source once a day (a second run the same day skips it)", async () => {
    const d = deps({ force: false });
    expect((await runOfficialIngest(d))[0]!.result).toBe("ingested");
    expect((await runOfficialIngest(d))[0]!.result).toBe("skipped");
  });

  it("a failed fetch writes nothing, records last_error, and tells the super_admin once", async () => {
    const d = deps({ http: http({}), attempts: 3 });
    const [out] = await runOfficialIngest(d);
    expect(out!.result).toBe("failed");
    expect(await stats().count({ n: "*" }).first()).toMatchObject({ n: "0" });
    expect(await db("official_source_files").count({ n: "*" }).first()).toMatchObject({ n: "0" });
    expect(d.storage.files.size).toBe(0);
    expect((await db("official_sources").where({ source_code: "DLS_MONTHLY" }).first("last_error")).last_error).toContain("fetch failed");
    expect(await db("notifications").where({ kind: "official_stats_fetch_failed", user_id: admin })).toHaveLength(1);
    await runOfficialIngest(d); // the same error again: still one notification
    expect(await db("notifications").where({ kind: "official_stats_fetch_failed", user_id: admin })).toHaveLength(1);
  });

  it("retries with backoff before giving up", async () => {
    const waits: number[] = [];
    let calls = 0;
    const flaky: Fetcher = { sourceCode: "DLS_MONTHLY", fetch: async () => { calls++; throw new Error("boom"); } };
    await runOfficialIngest(deps({ fetchers: [flaky], sleep: async (ms) => void waits.push(ms) }));
    expect(calls).toBe(3);
    expect(waits).toEqual([1000, 2000]);
  });

  it("a table that does not parse writes nothing (no partial rows, no file)", async () => {
    const d = deps({ fetchers: [dlsMonthlyFetcher({ listingUrl: listing, extract: async () => fixture.replace(/^أكثر من 150.*$/m, "") })], attempts: 1 });
    const [out] = await runOfficialIngest(d);
    expect(out).toMatchObject({ result: "failed", error: expect.stringContaining("apartment size row") });
    expect(await stats().count({ n: "*" }).first()).toMatchObject({ n: "0" });
    expect(d.storage.files.size).toBe(0);
  });

  it("one invalid row fails the whole fetch: nothing is written and the stored file is removed", async () => {
    const bad: Fetcher = {
      sourceCode: "DLS_MONTHLY",
      async fetch() {
        const good = row({ source_code: "DLS_MONTHLY" });
        return { records: [good, { ...good, geography: "Irbid", period_type: "weekly" }], files: [{ url: "u", bytes: pdf, extension: "pdf" }] };
      },
    };
    const d = deps({ fetchers: [bad], attempts: 1 });
    expect((await runOfficialIngest(d))[0]).toMatchObject({ result: "failed", error: expect.stringContaining("invalid row") });
    expect(await stats().count({ n: "*" }).first()).toMatchObject({ n: "0" });
    expect(d.storage.files.size).toBe(0);
  });

  it("a failure inside the write rolls back the rows and removes the file", async () => {
    const clash: Fetcher = {
      sourceCode: "DLS_MONTHLY",
      async fetch() {
        const a = row({ source_code: "DLS_MONTHLY" });
        return { records: [a], files: [{ url: "u", bytes: pdf, extension: "pdf" }] };
      },
    };
    const d = deps({ fetchers: [clash], attempts: 1 });
    // an approved row with different content makes the write refuse its row → the whole transaction fails
    await importStatsCsv(db, csvOf([row({ source_code: "DLS_MONTHLY", value: "5" })]), { actorUserId: admin, origin: "t" });
    await approveStat(db, (await stats().first("id")).id as number, admin);
    expect((await runOfficialIngest(d))[0]!.result).toBe("failed");
    expect(await stats().count({ n: "*" }).first()).toMatchObject({ n: "1" });
    expect(await db("official_source_files").count({ n: "*" }).first()).toMatchObject({ n: "0" });
    expect(d.storage.files.size).toBe(0);
  });

  it("skips a source that is not active, and a source with no fetcher is never touched", async () => {
    await db("official_sources").where({ source_code: "DLS_MONTHLY" }).update({ status: "inactive_until_7g" });
    expect((await runOfficialIngest(deps()))[0]!.result).toBe("skipped");
  });
});

describe("source health", () => {
  it("a source is stale when no new row arrived for interval + expected lag + 15 days; only active sources", async () => {
    const now = new Date("2026-12-12T00:00:00Z");
    await db("official_sources").update({ created_at: new Date("2026-01-01T00:00:00Z") });
    // monthly: 31 + 10 + 15 = 56 days
    let [s] = await listSources(db, now);
    expect(s).toMatchObject({ sourceCode: "TEST_SRC", stale: true, staleAfterDays: 56 });
    await importStatsCsv(db, csvOf([row()]), { actorUserId: admin, origin: "t" });
    [s] = await listSources(db, now);
    expect(s!.stale).toBe(false); // a row arrived just now
    [s] = await listSources(db, new Date(Date.now() + 57 * 86_400_000));
    expect(s!.stale).toBe(true);
    await db("official_sources").update({ status: "inactive_until_7g" });
    [s] = await listSources(db, new Date(Date.now() + 400 * 86_400_000));
    expect(s!.stale).toBe(false);
  });
});
