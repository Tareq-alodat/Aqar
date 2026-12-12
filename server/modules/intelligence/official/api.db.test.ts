import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Knex } from "knex";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seed, TEST_SEED } from "../../../db/seeds/01_dev_data";
import { createTestDb } from "../../../db/test/testDb";
import { officialStatsRouter } from "./api";
import { STATS_COLUMNS } from "./schema";
import type { Role } from "../../../../app/kernel/shared";

/** /api/v1/backoffice/official-stats: super_admin only, no-store, upload report, approve and reject. */

let db: Knex;
let server: Server;
let base: string;
let role: Role | null = "super_admin";
let userId = 0;

const row = (o: Record<string, string> = {}) => ({
  country_code: "JO", source_code: "API_SRC", publisher: "p", source_url: "https://example.org", source_kind: "official_pdf", metric_code: "sales_count", metric_ar: "ع", metric_en: "e",
  geography_level: "country", geography: "Jordan", property_type: "all", period_type: "month", period_start: "2024-08-01", period_end: "2024-08-31", value: "5", unit: "count", change_pct: "", change_vs: "",
  derivation: "reported", derivation_note: "", verification_tier: "T3", verification_note: "", published_at: "", collected_at: "", ...o,
});
const csv = (rows: Record<string, string>[]) => [STATS_COLUMNS.join(","), ...rows.map((r) => STATS_COLUMNS.map((c) => (r as Record<string, string>)[c] ?? "").join(","))].join("\n");
const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  userId = (await db("users").where({ role: "super_admin" }).first("id")).id as number;
  const app = express();
  app.use(express.json());
  app.use((_req, res, next) => {
    res.locals.session = role ? { familyId: "test-family", user: { id: userId, name: "Admin", email: "admin@aqar.test", role, locale: "ar", companyId: null, mustChangePassword: false } } : undefined;
    next();
  });
  app.use("/official-stats", officialStatsRouter({ db }));
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/official-stats`;
});
afterAll(async () => {
  server?.close();
  await db?.destroy();
});
beforeEach(async () => {
  role = "super_admin";
  await db.raw("TRUNCATE official_market_stats, official_source_files, official_sources RESTART IDENTITY CASCADE");
  await db("official_sources").insert({ source_code: "API_SRC", publisher: "p", country_code: "JO", dataset: "d", frequency: "monthly", expected_lag_days: 10, status: "active" });
});

describe("official-stats API", () => {
  it("answers 401 without a session and 403 to any other role, always no-store", async () => {
    role = null;
    expect((await fetch(base)).status).toBe(401);
    for (const r of ["supervisor", "agent", "owner"] as const) {
      role = r;
      const res = await fetch(base);
      expect(res.status).toBe(403);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect((await post("/import", { csv: csv([row()]) })).status).toBe(403);
      expect((await post("/1/approve", {})).status).toBe(403);
    }
  });

  it("dry run writes nothing; import reports; approve and reject work and need a reason", async () => {
    const dry = await (await post("/import", { csv: csv([row(), row({ metric_code: "BAD CODE" })]), dryRun: true })).json();
    expect(dry).toMatchObject({ dryRun: true, report: { total: 2, invalid: [{ line: 3 }] } });
    expect(await db("official_market_stats").count({ n: "*" }).first()).toMatchObject({ n: "0" });

    const imp = await (await post("/import", { csv: csv([row(), row({ geography: "Irbid" })]) })).json();
    expect(imp.report).toMatchObject({ inserted: 2, invalid: [] });
    const list = await (await fetch(`${base}?status=pending`)).json();
    expect(list.counts.pending).toBe(2);
    expect(list.list.items).toHaveLength(2);
    const [a, b] = list.list.items as Array<{ id: number }>;
    expect(await (await post(`/${a!.id}/approve`, {})).json()).toMatchObject({ status: "active" });
    expect((await post(`/${a!.id}/approve`, {})).status).toBe(409);
    expect((await post(`/${b!.id}/reject`, { reason: " " })).status).toBe(400);
    expect((await post(`/${b!.id}/reject`, { reason: "wrong table" })).status).toBe(200);
    expect((await post("/999999/approve", {})).status).toBe(404);
    expect((await post("/import", { nope: true })).status).toBe(400);
    expect((await fetch(`${base}?status=bogus`)).status).toBe(400);
  });
});
