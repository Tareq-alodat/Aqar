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
import { approveStat, d as dateOf, listSources, listStats, OfficialStatsError, rejectStat, retireStat, statusCounts } from "./reviewService";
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
// status_history and audit_log are append-only and stats ids restart in every test: only look at rows this test wrote.
let historyFloor = 0;
let auditFloor = 0;
const history = () => db("status_history").where("id", ">", historyFloor).where({ entity_type: "official_stat" });
const audits = () => db("audit_log").where("id", ">", auditFloor);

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
  historyFloor = Number((await db("status_history").max({ m: "id" }).first())?.m ?? 0);
  auditFloor = Number((await db("audit_log").max({ m: "id" }).first())?.m ?? 0);
  await db("official_sources").insert({ source_code: "TEST_SRC", publisher: "Test", country_code: "JO", dataset: "Test", frequency: "monthly", expected_lag_days: 10, status: "active" });
});

describe("import", () => {
  it("loads the seed registry as is and the seed statistics as pending, reporting the one placeholder as invalid", async () => {
    const reg = await importRegistryCsv(db, seedCsv("source_registry.csv"));
    expect(reg).toMatchObject({ total: 14, inserted: 14, updated: 0, invalid: [] });
    expect(await db("official_sources").where({ source_code: "DXB_DLD" }).first("status")).toMatchObject({ status: "inactive_until_7g" });
    expect(await importRegistryCsv(db, seedCsv("source_registry.csv"))).toMatchObject({ inserted: 0, updated: 14 });

    const dls = await importStatsCsv(db, seedCsv("jo_dls_monthly_market.csv"), { actorUserId: admin, origin: "test" });
    const dos = await importStatsCsv(db, seedCsv("jo_dos_building_permits.csv"), { actorUserId: admin, origin: "test" });
    const macro = await importStatsCsv(db, seedCsv("jo_macro_indicators.csv"), { actorUserId: admin, origin: "test" });
    expect([dls.inserted, dls.invalid.length]).toEqual([72, 0]);
    expect([dos.inserted, dos.invalid.length]).toEqual([9, 0]);
    expect([macro.inserted, macro.invalid.length]).toEqual([3, 1]);
    expect(await statusCounts(db)).toEqual({ pending: 84, active: 0, superseded: 0, rejected: 0, retired: 0 });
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
    expect(r.invalid).toEqual([{ line: 2, reason: "already active with different content; retire it first (back office, with a reason)" }]);
    expect(Number((await stats().where({ id }).first("value")).value)).toBe(100);
    // audit_log is append-only: other runs leave rows, so look at this actor's newest two.
    const audits = await db("audit_log").where({ action: "official_stats_imported", actor_user_id: admin }).orderBy("id", "desc").limit(2);
    expect(audits.map((a) => a.after.invalid)).toEqual([1, 0]);
  });

  it("an approved row whose figures are unchanged but whose provenance differs (a newer file of the same series) is left as it is", async () => {
    await importStatsCsv(db, csvOf([row()]), { actorUserId: admin, origin: "t" });
    const id = (await stats().first("id")).id as number;
    await approveStat(db, id, admin);
    const newer = row({ published_at: "2024-10-07", source_url: "https://example.org/y", verification_note: "newer file" });
    expect(await importStatsCsv(db, csvOf([newer]), { actorUserId: admin, origin: "t" })).toMatchObject({ unchanged: 1, updated: 0, invalid: [] });
    expect(await stats().where({ id }).first("status", "source_url", "published_at")).toMatchObject({ status: "active", source_url: "https://example.org/x", published_at: "2024-09-09" });
    // a changed figure is still refused
    expect((await importStatsCsv(db, csvOf([row({ value: "101", published_at: "2024-10-07" })]), { actorUserId: admin, origin: "t" })).invalid).toHaveLength(1);
  });

  it("writes nothing for invalid rows and says why", async () => {
    const r = await importStatsCsv(db, csvOf([row({ derivation: "derived" }), row({ geography: "Zarqa" })]), { actorUserId: admin, origin: "t" });
    expect(r.invalid).toEqual([{ line: 2, reason: expect.stringContaining("derivation_note") }]);
    expect(r.inserted).toBe(1);
  });

  it("the database refuses a derived row without a note, any tier but T3, and an unregistered source", async () => {
    const base = { country_code: "JO", source_code: "TEST_SRC", publisher: "p", source_url: "u", source_kind: "manual", metric_code: "m", metric_ar: "a", metric_en: "e", geography_level: "country", geography: "Jordan", property_type: "all", period_type: "month", period_start: "2024-01-01", period_end: "2024-01-31", unit: "count" };
    await expect(stats().insert({ ...base, derivation: "derived", verification_tier: "T3" })).rejects.toThrow();
    await expect(stats().insert({ ...base, derivation: "reported", verification_tier: "T9" })).rejects.toThrow();
    // official aggregates are T3 only: a T1 / T5 tag would pass the valuation-input guard
    await expect(stats().insert({ ...base, derivation: "reported", verification_tier: "T1" })).rejects.toThrow(/official_stats_tier/);
    await expect(stats().insert({ ...base, derivation: "reported", verification_tier: "T5" })).rejects.toThrow(/official_stats_tier/);
    // source_code is a foreign key to official_sources
    await expect(stats().insert({ ...base, source_code: "NOT_REGISTERED", derivation: "reported", verification_tier: "T3" })).rejects.toThrow(/foreign key/);
    await stats().insert({ ...base, derivation: "reported", verification_tier: "T3" }); // the same row, valid
  });

  it("the importer refuses a non-T3 row and a row naming an unregistered source, with the reason", async () => {
    const r = await importStatsCsv(db, csvOf([row({ verification_tier: "T1" }), row({ source_code: "NOPE", geography: "Irbid" }), row({ geography: "Zarqa" })]), { actorUserId: admin, origin: "t" });
    expect(r.invalid).toEqual([
      { line: 2, reason: expect.stringContaining("tier T3 only") },
      { line: 3, reason: "source_code: NOPE is not a registered source (load the registry first)" },
    ]);
    expect(r.inserted).toBe(1);
  });

  it("every status a row gets is written to status_history (import, re-import)", async () => {
    await importStatsCsv(db, csvOf([row()]), { actorUserId: admin, origin: "t" });
    const id = (await stats().first("id")).id as number;
    await rejectStat(db, id, admin, "typo");
    await importStatsCsv(db, csvOf([row({ value: "101" })]), { actorUserId: admin, origin: "t" });
    const h = await history().where({ entity_id: id }).orderBy("id");
    expect(h.map((x) => [x.from_status, x.to_status, x.reason])).toEqual([
      [null, "pending", "imported"],
      ["pending", "rejected", "typo"],
      ["rejected", "pending", "re-imported with new content"],
    ]);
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

  it("official_api and official_pdf have the same rank: the first one active stays, the second is stored superseded (one active value per series)", async () => {
    await importStatsCsv(db, csvOf([official, row({ source_kind: "official_api", value: "101" })]), { actorUserId: admin, origin: "t" });
    await approveStat(db, await idOf("official_pdf"), admin);
    expect(await approveStat(db, await idOf("official_api"), admin)).toEqual({ status: "superseded", supersededCount: 0 });
    expect((await stats().where({ source_kind: "official_pdf" }).first("status")).status).toBe("active");
    // to switch to the API value: retire the PDF row (with a reason), then approve the superseded API row.
    await retireStat(db, await idOf("official_pdf"), admin, "the API publishes the revised figure");
    expect(await stats().where({ status: "active" }).count({ n: "*" }).first()).toMatchObject({ n: "0" });
    expect(await approveStat(db, await idOf("official_api"), admin)).toEqual({ status: "active", supersededCount: 0 });
    // a superseded row whose active rival is still there stays superseded when approved
    await importStatsCsv(db, csvOf([press]), { actorUserId: admin, origin: "t" });
    expect(await approveStat(db, await idOf("secondary_press"), admin)).toEqual({ status: "superseded", supersededCount: 0 });
  });

  it("the database keeps at most one active row per series (partial unique index)", async () => {
    await importStatsCsv(db, csvOf([official, press]), { actorUserId: admin, origin: "t" });
    await stats().where({ source_kind: "official_pdf" }).update({ status: "active" });
    await expect(stats().where({ source_kind: "secondary_press" }).update({ status: "active" })).rejects.toThrow(/official_market_stats_one_active/);
  });

  it("two concurrent approvals of rival rows: exactly one active, whatever the order (advisory lock per series)", async () => {
    for (let round = 0; round < 5; round++) {
      await db.raw("TRUNCATE official_market_stats RESTART IDENTITY CASCADE");
      // same rank: one wins, the other is superseded
      await importStatsCsv(db, csvOf([official, row({ source_kind: "official_api", value: "101" })]), { actorUserId: admin, origin: "t" });
      const [a, b] = [await idOf("official_pdf"), await idOf("official_api")];
      const results = await Promise.all([approveStat(db, a, admin), approveStat(db, b, admin)]);
      expect(results.map((x) => x.status).sort()).toEqual(["active", "superseded"]);
      expect(await stats().where({ status: "active" }).count({ n: "*" }).first()).toMatchObject({ n: "1" });
      // different rank: the official row ends active and the press row superseded, in either order
      await db.raw("TRUNCATE official_market_stats RESTART IDENTITY CASCADE");
      await importStatsCsv(db, csvOf([press, official]), { actorUserId: admin, origin: "t" });
      const [p, o] = [await idOf("secondary_press"), await idOf("official_pdf")];
      await Promise.all(round % 2 ? [approveStat(db, p, admin), approveStat(db, o, admin)] : [approveStat(db, o, admin), approveStat(db, p, admin)]);
      expect((await stats().where({ id: o }).first("status")).status).toBe("active");
      expect((await stats().where({ id: p }).first("status")).status).toBe("superseded");
    }
  });

  it("approval writes status_history for the approved row and for every row it supersedes", async () => {
    await importStatsCsv(db, csvOf([press, official]), { actorUserId: admin, origin: "t" });
    const [p, o] = [await idOf("secondary_press"), await idOf("official_pdf")];
    await approveStat(db, p, admin);
    await approveStat(db, o, admin);
    const hist = async (id: number) => (await history().where({ entity_id: id }).orderBy("id")).map((x) => [x.from_status, x.to_status]);
    expect(await hist(p)).toEqual([[null, "pending"], ["pending", "active"], ["active", "superseded"]]);
    expect(await hist(o)).toEqual([[null, "pending"], ["pending", "active"]]);
  });

  it("a wrong ACTIVE row is retired with a reason (audited, status_history), then corrected by a re-import and a new approval", async () => {
    await importStatsCsv(db, csvOf([official]), { actorUserId: admin, origin: "t" });
    const id = await idOf("official_pdf");
    // reject stays pending-only; retire is active-only and needs a reason
    await approveStat(db, id, admin);
    await expect(rejectStat(db, id, admin, "x")).rejects.toMatchObject({ code: "not_pending" });
    await expect(retireStat(db, id, admin, " ")).rejects.toMatchObject({ code: "reason_required" });
    await retireStat(db, id, admin, "the report was revised: 120, not 100");
    await expect(retireStat(db, id, admin, "again")).rejects.toMatchObject({ code: "not_active" });
    expect(await stats().where({ id }).first("status", "status_reason")).toMatchObject({ status: "retired", status_reason: "the report was revised: 120, not 100" });
    expect(await audits().where({ action: "official_stats_retired", entity_id: id }).first("reason", "before")).toMatchObject({ reason: "the report was revised: 120, not 100", before: { status: "active", value: "100.000000" } });
    // the corrected value: the retired row takes it and is pending again; approving it makes it active
    expect(await importStatsCsv(db, csvOf([row({ value: "120" })]), { actorUserId: admin, origin: "t" })).toMatchObject({ updated: 1, invalid: [] });
    expect(await approveStat(db, id, admin)).toMatchObject({ status: "active" });
    expect(Number((await stats().where({ id }).first("value")).value)).toBe(120);
    const h = await history().where({ entity_id: id }).orderBy("id");
    expect(h.map((x) => `${x.from_status ?? "∅"}→${x.to_status}`)).toEqual(["∅→pending", "pending→active", "active→retired", "retired→pending", "pending→active"]);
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
    expect(await audits().where({ action: "official_stats_rejected", entity_id: id }).first("reason")).toMatchObject({ reason: "wrong table" });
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
  const fixture = readFileSync(path.join(__dirname, "fixtures/dls-monthly-6920-excerpt.txt"), "utf8");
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
    const d = deps({ fetchers: [dlsMonthlyFetcher({ listingUrl: listing, extract: async () => fixture.replace(/^\s*10,198\s+6,378\s+7,087\s+2024\s*$/m, "") })], attempts: 1 });
    const [out] = await runOfficialIngest(d);
    expect(out).toMatchObject({ result: "failed", error: expect.stringContaining("apartment size row") });
    expect(await stats().count({ n: "*" }).first()).toMatchObject({ n: "0" });
    expect(d.storage.files.size).toBe(0);
  });

  it("one invalid row skips its whole file (here the only one, so the run fails): nothing is written, no file kept", async () => {
    const bad: Fetcher = {
      sourceCode: "DLS_MONTHLY",
      async fetch() {
        const good = row({ source_code: "DLS_MONTHLY" });
        return { files: [{ url: "u", bytes: pdf, extension: "pdf", records: [good, { ...good, geography: "Irbid", period_type: "weekly" }] }] };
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
        return { files: [{ url: "u", bytes: pdf, extension: "pdf", records: [a] }] };
      },
    };
    const d = deps({ fetchers: [clash], attempts: 1 });
    // an approved row with different content makes the write refuse its row → that file is rolled back; it was the only one
    await importStatsCsv(db, csvOf([row({ source_code: "DLS_MONTHLY", value: "5" })]), { actorUserId: admin, origin: "t" });
    await approveStat(db, (await stats().first("id")).id as number, admin);
    expect((await runOfficialIngest(d))[0]!.result).toBe("failed");
    expect(await stats().count({ n: "*" }).first()).toMatchObject({ n: "1" });
    expect(await db("official_source_files").count({ n: "*" }).first()).toMatchObject({ n: "0" });
    expect(d.storage.files.size).toBe(0);
  });

  it("several files in one run: a bad file and a second report for the same period are skipped, the others go in, each row with its own file", async () => {
    const aug = row({ source_code: "DLS_MONTHLY" });
    const sep = row({ source_code: "DLS_MONTHLY", period_start: "2024-09-01", period_end: "2024-09-30", value: "120" });
    const [fa, fb, fc, fd] = ["a", "b", "c", "d"].map((x) => Buffer.from(`%PDF-1.4 ${x}`));
    let calls = 0;
    const many: Fetcher = {
      sourceCode: "DLS_MONTHLY",
      async fetch() {
        calls++;
        return {
          files: [
            { url: "https://x/aug.pdf", bytes: fa!, extension: "pdf", records: [aug] },
            { url: "https://x/old.pdf", bytes: fb!, extension: "pdf", error: "governorate row not found or incomplete" },
            { url: "https://x/aug-again.pdf", bytes: fc!, extension: "pdf", records: [{ ...aug, value: "101" }] },
            { url: "https://x/sep.pdf", bytes: fd!, extension: "pdf", records: [sep] },
          ],
        };
      },
    };
    const d = deps({ fetchers: [many], attempts: 1 });
    const [out] = await runOfficialIngest(d);
    expect(out).toMatchObject({ result: "ingested", report: { inserted: 2 } });
    expect(out!.skippedFiles!.map((f) => f.url)).toEqual(["https://x/old.pdf", "https://x/aug-again.pdf"]);
    expect(out!.skippedFiles![1]!.reason).toContain("same period as https://x/aug.pdf");
    // provenance: each row records the file it came from
    const files = await db("official_source_files").orderBy("id").select("id", "url");
    expect(files.map((f) => f.url)).toEqual(["https://x/aug.pdf", "https://x/sep.pdf"]);
    const byPeriod = Object.fromEntries((await stats().select("period_start", "source_file_id")).map((x) => [x.period_start, Number(x.source_file_id)]));
    expect(byPeriod).toEqual({ "2024-08-01": Number(files[0]!.id), "2024-09-01": Number(files[1]!.id) });
    // skipped originals are not kept (so a later run tries them again)
    expect(d.storage.files.size).toBe(2);
    // a partial run: success AND the skipped files named in last_error, the super_admin told once
    const src = await db("official_sources").where({ source_code: "DLS_MONTHLY" }).first("last_error", "last_success_at");
    expect(src.last_success_at).not.toBeNull();
    expect(src.last_error).toMatch(/^2 file\(s\) skipped: https:\/\/x\/old\.pdf/);
    expect(await db("notifications").where({ kind: "official_stats_fetch_failed", user_id: admin })).toHaveLength(1);
    // the next run: the stored files are known; the old file is tried again (still skipped, not stored)
    const [again] = await runOfficialIngest(d);
    expect(calls).toBe(2);
    expect(again!.skippedFiles!.map((f) => f.url)).toEqual(["https://x/old.pdf"]);
    expect(d.storage.files.size).toBe(3); // aug-again is no longer a clash inside the run: its rows are compared with the stored ones
  });

  it("a file whose rows the database refuses is rolled back alone; the other files of the run still go in", async () => {
    await importStatsCsv(db, csvOf([row({ source_code: "DLS_MONTHLY", value: "5" })]), { actorUserId: admin, origin: "t" });
    await approveStat(db, (await stats().first("id")).id as number, admin);
    const two: Fetcher = {
      sourceCode: "DLS_MONTHLY",
      async fetch() {
        return {
          files: [
            { url: "https://x/conflict.pdf", bytes: Buffer.from("c"), extension: "pdf", records: [row({ source_code: "DLS_MONTHLY", value: "6" })] },
            { url: "https://x/sep.pdf", bytes: Buffer.from("s"), extension: "pdf", records: [row({ source_code: "DLS_MONTHLY", period_start: "2024-09-01", period_end: "2024-09-30" })] },
          ],
        };
      },
    };
    const d = deps({ fetchers: [two], attempts: 1 });
    const [out] = await runOfficialIngest(d);
    expect(out).toMatchObject({ result: "ingested", report: { inserted: 1 } });
    expect(out!.skippedFiles).toEqual([{ url: "https://x/conflict.pdf", reason: expect.stringContaining("already active with different content") }]);
    expect((await db("official_source_files").select("url")).map((f) => f.url)).toEqual(["https://x/sep.pdf"]);
    expect([...d.storage.files.keys()]).toHaveLength(1);
    expect(Number((await stats().where({ period_start: "2024-08-01" }).first("value")).value)).toBe(5);
  });

  it("skips a source that is not active, and a source with no fetcher is never touched", async () => {
    await db("official_sources").where({ source_code: "DLS_MONTHLY" }).update({ status: "inactive_until_7g" });
    expect((await runOfficialIngest(deps()))[0]!.result).toBe("skipped");
  });
});

describe("scheduled ingestion of series files (real DoS and CBJ answers)", () => {
  const cpi = readFileSync(path.join(__dirname, "fixtures/dos-cpi-rent.jsonstat.json"), "utf8");
  const workbook = readFileSync(path.join(__dirname, "fixtures/cbj-deposit-companies.xlsx"));
  const page = readFileSync(path.join(__dirname, "fixtures/cbj-bulletin-page-excerpt.html"), "utf8");
  const apiBase = "https://jorinfo.dos.gov.jo/Databank/api/v1/en/DOS_Database";
  const listUrl = "https://www.cbj.gov.jo/AR/List/bulletin";
  const fileUrl = "https://www.cbj.gov.jo/ebv4.0/root_storage/ar/eb_list_page/%D8%A5%D8%AD%D8%B5%D8%A7%D8%A1%D8%A7%D8%AA_%D8%B4%D8%B1%D9%83%D8%A7%D8%AA_%D8%A7%D9%84%D8%A5%D9%8A%D8%AF%D8%A7%D8%B9-8.xlsx";
  const deps = (http: HttpClient, fetchers: Fetcher[]) => ({
    db, storage: new MemoryStorage(), http, fetchers, superAdminIds: async () => [admin], sleep: async () => undefined, force: true, now: () => new Date("2026-12-12T09:00:00Z"),
  }) as Parameters<typeof runOfficialIngest>[0] & { storage: MemoryStorage };
  const pxweb = (answer: () => string): HttpClient => ({
    get: async () => ({ status: 404, bytes: Buffer.alloc(0), text: () => "" }),
    post: async () => { const body = answer(); return { status: 200, bytes: Buffer.from(body), text: () => body }; },
  });
  const cbj = (bytes: Buffer, lastModified: string): HttpClient => ({
    async get(url) {
      const body = url === listUrl ? Buffer.from(page) : url === fileUrl ? bytes : Buffer.alloc(0);
      return { status: body.length ? 200 : 404, bytes: body, text: () => body.toString("utf8"), header: (n) => (n === "last-modified" ? lastModified : null) };
    },
  });
  beforeEach(async () => {
    await db("official_sources").where({ source_code: "TEST_SRC" }).delete();
    for (const code of ["DOS_CPI_RENT", "CBJ_RATES"]) await db("official_sources").insert({ source_code: code, publisher: "Test", country_code: "JO", dataset: code, frequency: "monthly", expected_lag_days: 45, status: "active" });
  });

  it("DoS CPI rents: 200 pending rows with the answer kept; the next day's answer (same data, new query time) brings nothing new", async () => {
    const { dosCpiRentFetcher } = await import("./fetchers/dosCpiRent");
    const d = deps(pxweb(() => cpi), [dosCpiRentFetcher({ apiBase })]);
    const [out] = await runOfficialIngest(d);
    expect(out).toMatchObject({ sourceCode: "DOS_CPI_RENT", result: "ingested", report: { inserted: 200 } });
    expect(await statusCounts(db)).toMatchObject({ pending: 200, active: 0 });
    expect(Number((await stats().where({ metric_code: "rent_inflation_yoy", period_start: "2026-02-01" }).first("value")).value)).toBe(3.9);
    const file = await db("official_source_files").where({ source_code: "DOS_CPI_RENT" }).first();
    expect(JSON.parse(d.storage.files.get(file.storage_key)!.toString("utf8")).dataset.updated).toBeUndefined();
    const nextDay = deps(pxweb(() => cpi.replace(/"updated":"[^"]*"/, '"updated":"2026-12-13T08:00:00Z"')), [dosCpiRentFetcher({ apiBase })]);
    expect((await runOfficialIngest(nextDay))[0]!.result).toBe("no_new_data");
  });

  it("CBJ rate: a newer workbook repeating the same history goes in; approved months stay as approved, the pending ones take the new file date", async () => {
    const { cbjRatesFetcher } = await import("./fetchers/cbjRates");
    const fetchers = [cbjRatesFetcher({ listUrl })];
    expect((await runOfficialIngest(deps(cbj(workbook, "Mon, 07 Dec 2026 07:48:40 GMT"), fetchers)))[0]).toMatchObject({ result: "ingested", report: { inserted: 106 } });
    const oct = (await stats().where({ metric_code: "loans_advances_rate", period_start: "2026-10-01" }).first("id")).id as number;
    await approveStat(db, oct, admin);
    // the next release: other bytes (here: the same workbook with bytes after its ZIP directory), a new date, the same figures.
    const next = Buffer.concat([workbook, Buffer.from("next release")]);
    const [out] = await runOfficialIngest(deps(cbj(next, "Thu, 07 Jan 2027 07:48:40 GMT"), fetchers));
    expect(out).toMatchObject({ result: "ingested", report: { unchanged: 1, updated: 105, invalid: [] }, skippedFiles: [] });
    expect(await stats().where({ id: oct }).first("status", "published_at")).toMatchObject({ status: "active", published_at: "2026-12-07" });
    expect(await stats().where({ period_start: "2026-09-01", metric_code: "loans_advances_rate" }).first("status", "published_at")).toMatchObject({ status: "pending", published_at: "2027-01-07" });
    expect(await db("official_source_files").where({ source_code: "CBJ_RATES" }).count({ n: "*" }).first()).toMatchObject({ n: "2" });
  });
});

describe("source health", () => {
  it("a source is stale when its newest data period ended more than interval + expected lag + 15 days ago; only active sources", async () => {
    const now = new Date("2026-12-12T00:00:00Z");
    await db("official_sources").update({ created_at: new Date("2026-01-01T00:00:00Z") });
    // monthly: 31 + 10 + 15 = 56 days; no data yet → measured from the registration (2026-01-01)
    let [s] = await listSources(db, now);
    expect(s).toMatchObject({ sourceCode: "TEST_SRC", stale: true, staleAfterDays: 56, lastDataAt: null });
    // importing OLD data today does not make the source look fresh: staleness follows period_end, not the import time
    await importStatsCsv(db, csvOf([row()]), { actorUserId: admin, origin: "t" }); // period ends 2024-08-31
    [s] = await listSources(db, now);
    expect(s).toMatchObject({ stale: true, lastDataAt: "2024-08-31T00:00:00.000Z" });
    // data for November 2026 (ends 2026-11-30): fresh on 2026-12-12, stale 57 days after its period end
    await importStatsCsv(db, csvOf([row({ period_start: "2026-11-01", period_end: "2026-11-30" })]), { actorUserId: admin, origin: "t" });
    [s] = await listSources(db, now);
    expect(s!.stale).toBe(false);
    [s] = await listSources(db, new Date("2027-01-25T00:00:00Z")); // 56 days after 2026-11-30
    expect(s!.stale).toBe(false);
    [s] = await listSources(db, new Date("2027-01-26T00:00:00Z")); // 57 days
    expect(s!.stale).toBe(true);
    // a rejected or retired row does not count as data
    await rejectStat(db, (await stats().where({ period_start: "2026-11-01" }).first("id")).id as number, admin, "wrong");
    [s] = await listSources(db, now);
    expect(s!.stale).toBe(true);
    await db("official_sources").update({ status: "inactive_until_7g" });
    [s] = await listSources(db, new Date("2028-01-01T00:00:00Z"));
    expect(s!.stale).toBe(false);
  });
});

describe("dates do not shift on a server east of UTC (TZ=Asia/Amman)", () => {
  const original = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "Asia/Amman";
  });
  afterAll(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  it("runs in UTC+3 (the guard itself)", () => {
    expect(new Date(2024, 7, 31).getTimezoneOffset()).toBe(-180);
    // what node-pg would build for DATE '2024-08-31' without the type parser, and what toISOString made of it
    expect(new Date(2024, 7, 31).toISOString().slice(0, 10)).toBe("2024-08-30");
    expect(dateOf(new Date(2024, 7, 31))).toBe("2024-08-31");
  });
  it("DATE columns come back as the plain string; re-imports stay idempotent; the listed period does not move", async () => {
    const csv = csvOf([row(), row({ geography: "Irbid" })]);
    expect(await importStatsCsv(db, csv, { actorUserId: admin, origin: "t" })).toMatchObject({ inserted: 2 });
    const raw = await stats().first("period_start", "period_end", "published_at");
    expect(raw).toEqual({ period_start: "2024-08-01", period_end: "2024-08-31", published_at: "2024-09-09" });
    expect(await importStatsCsv(db, csv, { actorUserId: admin, origin: "t" })).toMatchObject({ inserted: 0, updated: 0, unchanged: 2 });
    // an approved row is not refused as "different content" on a re-import of the same file
    await approveStat(db, (await stats().where({ geography: "Amman" }).first("id")).id as number, admin);
    expect(await importStatsCsv(db, csv, { actorUserId: admin, origin: "t" })).toMatchObject({ unchanged: 2, invalid: [] });
    const listed = await listStats(db, { status: "active", page: 1 });
    expect([listed.items[0]!.periodStart, listed.items[0]!.periodEnd]).toEqual(["2024-08-01", "2024-08-31"]);
  });
});
