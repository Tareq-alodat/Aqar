import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { dosPermitsFetcher, parseDosPermits, T1_QUERY, T3_QUERY } from "./fetchers/dosPermits";
import { validateStatsCsv } from "./importService";
import { STATS_COLUMNS } from "./schema";

/**
 * The DoS building-licences fetcher on the real PxWeb answers (fixtures/dos-permits-build-t1.jsonstat.json and
 * …-t3…: tables 19/BUILD_T1 and 19/BUILD_T3 in full, JSON-stat 1.0, fetched 2026-12-12). The expected figures are the
 * tables' own sums.
 */
const t1 = readFileSync(path.join(__dirname, "fixtures/dos-permits-build-t1.jsonstat.json"), "utf8");
const t3 = readFileSync(path.join(__dirname, "fixtures/dos-permits-build-t3.jsonstat.json"), "utf8");
const base = "https://jorinfo.dos.gov.jo/Databank/api/v1/en/DOS_Database";
const ctx = { t1Url: `${base}/19/BUILD_T1`, t3Url: `${base}/19/BUILD_T3`, collectedAt: "2026-12-12", now: new Date("2026-12-12T00:00:00Z") };
const csvOf = (rows: Record<string, string>[]) => [STATS_COLUMNS.join(","), ...rows.map((r) => STATS_COLUMNS.map((c) => `"${(r[c] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
/** Edit one cell of a real answer, by category code. */
const edit = (text: string, sel: Record<string, string>, v: number) => {
  const raw = JSON.parse(text);
  const ds = raw.dataset;
  let k = 0;
  ds.dimension.id.forEach((id: string, i: number) => {
    k = k * ds.dimension.size[i] + Object.keys(ds.dimension[id].category.index).indexOf(sel[id]!);
  });
  ds.value[k] = v;
  return JSON.stringify(raw);
};

describe("DoS building licences parser (real answers)", () => {
  const rows = parseDosPermits(t1, t3, ctx);
  const v = (metric: string, type: string, geography: string, start: string) => rows.find((r) => r.metric_code === metric && r.property_type === type && r.geography === geography && r.period_start === start)?.value;
  it("takes every published quarter from 2018 to 2026 Q3: 2024 is not in the tables and 2026 Q4 (all zeros) is not published yet", () => {
    const quarters = [...new Set(rows.map((r) => r.period_start))];
    expect(quarters).toHaveLength(31); // 2018–2023 and 2025: 7 × 4, 2026: 3
    expect(quarters.some((q) => q.startsWith("2024"))).toBe(false);
    expect(quarters.at(-1)).toBe("2026-07-01");
    expect(rows).toHaveLength(31 * 16);
    expect(rows.find((r) => r.period_start === "2026-07-01")).toMatchObject({ period_type: "quarter", period_end: "2026-09-30", source_kind: "official_api" });
  });
  it("2026 Q3: the country figures of BUILD_T1", () => {
    expect(v("building_permits", "residential", "Jordan", "2026-07-01")).toBe("6214");
    expect(v("building_permits", "nonresidential", "Jordan", "2026-07-01")).toBe("753");
    expect(v("licensed_area", "all", "Jordan", "2026-07-01")).toBe("2946");
    expect(v("new_building_permits", "all", "Jordan", "2026-07-01")).toBe("1520");
  });
  it("2026 Q3: new-building licences by governorate from BUILD_T3, adding up to the country figure", () => {
    expect(v("new_building_permits", "all", "Amman", "2026-07-01")).toBe("805");
    expect(v("new_building_permits", "all", "Irbid", "2026-07-01")).toBe("285");
    expect(v("new_building_permits", "all", "Aqaba", "2026-07-01")).toBe("92");
    const govs = rows.filter((r) => r.geography_level === "governorate" && r.period_start === "2026-07-01");
    expect(govs).toHaveLength(12);
    expect(govs.reduce((a, r) => a + Number(r.value), 0)).toBe(1520);
  });
  it("every row passes the upload validation as a T3 row", () => {
    const { rows: ok, report } = validateStatsCsv(csvOf(rows));
    expect(report.invalid).toEqual([]);
    expect(ok).toHaveLength(rows.length);
  });
  it("refuses tables that do not reconcile, or are not the expected ones", () => {
    // one more new residential licence in BUILD_T1 (Greater Amman, 2025 Q2): T1 ≠ T3.
    const more = edit(t1, { KIND_SIDE: "1", KIND_BUILD: "1", KIND_LICS: "1", ROUND: "2", TIME: "2025" }, 9999);
    expect(() => parseDosPermits(more, t3, ctx)).toThrow(/does not reconcile: 2025 Q2 new-building licences: BUILD_T1 \d+ ≠ BUILD_T3 1452/);
    // the tables swapped.
    expect(() => parseDosPermits(t3, t1, ctx)).toThrow(/dimension KIND_SIDE not found/);
    // a governorate relabelled.
    expect(() => parseDosPermits(t1, t3.replace('"Aqaba"', '"Elsewhere"'), ctx)).toThrow(/code 34 is "Elsewhere"/);
    // figures in a quarter that has not ended.
    expect(() => parseDosPermits(t1, t3, { ...ctx, now: new Date("2026-09-15T00:00:00Z") })).toThrow(/2026 Q3 has figures but has not ended/);
    // 2026 Q4 published in BUILD_T1 only.
    const q4 = edit(t1, { KIND_SIDE: "1", KIND_BUILD: "1", KIND_LICS: "1", ROUND: "4", TIME: "2026" }, 300);
    expect(() => parseDosPermits(q4, t3, { ...ctx, now: new Date("2027-02-01T00:00:00Z") })).toThrow(/2026 Q4 new-building licences: BUILD_T1 300 ≠ BUILD_T3 0/);
  });
});

describe("DoS building licences fetcher", () => {
  const now = new Date("2026-12-12T00:00:00Z");
  const http = (answers: Record<string, string>) => ({
    posts: [] as Array<{ url: string; body: unknown }>,
    get: async () => ({ status: 404, bytes: Buffer.alloc(0), text: () => "" }),
    async post(u: string, b: string) {
      this.posts.push({ url: u, body: JSON.parse(b) });
      const body = answers[u];
      return body === undefined ? { status: 404, bytes: Buffer.alloc(0), text: () => "" } : { status: 200, bytes: Buffer.from(body), text: () => body };
    },
  });
  it("queries both tables naming every dimension and returns one file with both answers", async () => {
    const h = http({ [ctx.t1Url]: t1, [ctx.t3Url]: t3 });
    const r = await dosPermitsFetcher({ apiBase: base }).fetch({ http: h, now, knownHashes: new Set() });
    expect(h.posts.map((p) => p.url)).toEqual([ctx.t1Url, ctx.t3Url]);
    expect((h.posts[0]!.body as { query: Array<{ code: string }> }).query.map((q) => q.code)).toEqual(T1_QUERY.map((q) => q.code));
    expect((h.posts[1]!.body as { query: Array<{ code: string }> }).query.map((q) => q.code)).toEqual(T3_QUERY.map((q) => q.code));
    expect(r.files).toHaveLength(1);
    expect(Object.keys(JSON.parse(r.files[0]!.bytes.toString("utf8")))).toEqual(["19/BUILD_T1", "19/BUILD_T3"]);
    expect(r.files[0]!.records).toHaveLength(31 * 16);
  });
  it("a second run with the same data brings nothing new; a table that cannot be fetched fails the run", async () => {
    const { createHash } = await import("node:crypto");
    const first = await dosPermitsFetcher({ apiBase: base }).fetch({ http: http({ [ctx.t1Url]: t1, [ctx.t3Url]: t3 }), now, knownHashes: new Set() });
    const hash = createHash("sha256").update(first.files[0]!.bytes).digest("hex");
    const again = await dosPermitsFetcher({ apiBase: base }).fetch({ http: http({ [ctx.t1Url]: t1, [ctx.t3Url]: t3 }), now, knownHashes: new Set([hash]) });
    expect(again.files).toHaveLength(0);
    await expect(dosPermitsFetcher({ apiBase: base }).fetch({ http: http({ [ctx.t1Url]: t1 }), now, knownHashes: new Set() })).rejects.toThrow(/BUILD_T3 answered 404/);
  });
});
