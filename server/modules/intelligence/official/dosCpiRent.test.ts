import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { dosCpiRentFetcher, parseDosCpiRent } from "./fetchers/dosCpiRent";
import { stableBytes } from "./fetchers/pxweb";
import { validateStatsCsv } from "./importService";
import { STATS_COLUMNS } from "./schema";

/**
 * The DoS CPI rents fetcher on the real PxWeb answer (fixtures/dos-cpi-rent.jsonstat.json: table 15/CPI_T1, items 0, 04 and
 * 041, JSON-stat 1.0, fetched 2026-12-12). The expected figures are the table's own.
 */
const text = readFileSync(path.join(__dirname, "fixtures/dos-cpi-rent.jsonstat.json"), "utf8");
const url = "https://jorinfo.dos.gov.jo/Databank/api/v1/en/DOS_Database/15/CPI_T1";
const ctx = { url, collectedAt: "2026-12-12", now: new Date("2026-12-12T00:00:00Z") };
const csvOf = (rows: Record<string, string>[]) => [STATS_COLUMNS.join(","), ...rows.map((r) => STATS_COLUMNS.map((c) => `"${(r[c] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
/** Edit the real answer: set the rents value of one month. */
const withRent = (month: string, v: number | null) => {
  const raw = JSON.parse(text);
  const ds = raw.dataset;
  const times = Object.keys(ds.dimension.TIME.category.index);
  const items = Object.keys(ds.dimension.ITEM_CPI.category.index);
  ds.value[items.indexOf("041") * times.length + times.indexOf(month)] = v;
  return JSON.stringify(raw);
};

describe("DoS CPI rents parser (real answer)", () => {
  const rows = parseDosCpiRent(text, ctx);
  const v = (metric: string, start: string) => rows.find((r) => r.metric_code === metric && r.period_start === start)?.value;
  it("takes every month from January 2018 (the base year) to October 2026: 106 index rows and 94 YoY rows", () => {
    expect(rows.filter((r) => r.metric_code === "cpi_rent_index")).toHaveLength(106);
    expect(rows.filter((r) => r.metric_code === "rent_inflation_yoy")).toHaveLength(94);
    expect(rows[0]).toMatchObject({ period_start: "2018-01-01", period_end: "2018-01-31", value: "100", unit: "index_2018_100", source_kind: "official_api", property_type: "residential_rent" });
    expect(rows.some((r) => r.period_start < "2018-01-01")).toBe(false);
  });
  it("reads the published rents index", () => {
    expect(v("cpi_rent_index", "2026-10-01")).toBe("124.79");
    expect(v("cpi_rent_index", "2026-02-01")).toBe("122.73");
    expect(v("cpi_rent_index", "2025-02-01")).toBe("118.12");
  });
  it("derives the YoY change with its formula; February 2026 is 3.9 %, the figure the seed carried from a secondary source", () => {
    expect(v("rent_inflation_yoy", "2026-02-01")).toBe("3.9");
    expect(v("rent_inflation_yoy", "2026-10-01")).toBe("4.35");
    const r = rows.find((x) => x.metric_code === "rent_inflation_yoy" && x.period_start === "2026-02-01")!;
    expect(r).toMatchObject({ derivation: "derived", unit: "percent" });
    expect(r.derivation_note).toMatch(/041 Rents 2026M02 \/ 2025M02/);
  });
  it("every row passes the upload validation as a T3 row; published_at is empty (the API gives no data date)", () => {
    const { rows: ok, report } = validateStatsCsv(csvOf(rows));
    expect(report.invalid).toEqual([]);
    expect(ok).toHaveLength(200);
    expect(new Set(rows.map((r) => r.published_at))).toEqual(new Set([""]));
  });
  it("refuses a table that is not the expected one or does not reconcile", () => {
    expect(() => parseDosCpiRent(text.replace('"041 Rents"', '"041 Something else"'), ctx)).toThrow(/code 041 is "041 Something else"/);
    expect(() => parseDosCpiRent(text.replace("(2018=100)", "(2010=100)"), ctx)).toThrow(/not the 2018=100 index/);
    expect(() => parseDosCpiRent(withRent("2018-05".replace("-", "M"), 104), ctx)).toThrow(/2018 averages 100.33, not 100/);
    expect(() => parseDosCpiRent(withRent("2024M03", 150), ctx)).toThrow(/rents moved more than 25 % at 2024M03/);
    expect(() => parseDosCpiRent(withRent("2024M03", null), ctx)).toThrow(/rents 2024M03: no value/);
    expect(() => parseDosCpiRent(text, { ...ctx, now: new Date("2026-09-15T00:00:00Z") })).toThrow(/a month after today: 2026M10/);
    expect(() => parseDosCpiRent('{"dataset":{}}', ctx)).toThrow(/not a JSON-stat 1.0 dataset/);
  });
});

describe("DoS CPI rents fetcher", () => {
  const base = "https://jorinfo.dos.gov.jo/Databank/api/v1/en/DOS_Database";
  const posts: Array<{ url: string; body: string }> = [];
  const http = (status = 200, body = text) => ({
    get: async () => ({ status: 404, bytes: Buffer.alloc(0), text: () => "" }),
    post: async (u: string, b: string) => {
      posts.push({ url: u, body: b });
      return { status, bytes: Buffer.from(body), text: () => body };
    },
  });
  const now = new Date("2026-12-12T00:00:00Z");
  it("POSTs a JSON-stat 1.0 query for the rents item and returns one file with its rows", async () => {
    const r = await dosCpiRentFetcher({ apiBase: base }).fetch({ http: http(), now, knownHashes: new Set() });
    expect(posts.at(-1)!.url).toBe(`${base}/15/CPI_T1`);
    expect(JSON.parse(posts.at(-1)!.body)).toEqual({ query: [{ code: "ITEM_CPI", selection: { filter: "item", values: ["0", "04", "041"] } }], response: { format: "json-stat" } });
    expect(r.files).toHaveLength(1);
    expect(r.files[0]!.records).toHaveLength(200);
    expect(new Set(r.files[0]!.records!.map((x) => x.collected_at))).toEqual(new Set(["2026-12-12"]));
  });
  it("keeps the answer without its query time, so the same data has the same hash the next day", async () => {
    const later = text.replace(/"updated":"[^"]*"/, '"updated":"2026-12-13T08:00:00Z"');
    expect(stableBytes(later)).toEqual(stableBytes(text));
    const hash = createHash("sha256").update(stableBytes(text)).digest("hex");
    const r = await dosCpiRentFetcher({ apiBase: base }).fetch({ http: http(200, later), now, knownHashes: new Set([hash]) });
    expect(r.files).toHaveLength(0);
  });
  it("an answer that does not parse comes back as a skipped file with its reason; a refused query fails the fetch", async () => {
    const r = await dosCpiRentFetcher({ apiBase: base }).fetch({ http: http(200, text.replace("(2018=100)", "(2010=100)")), now, knownHashes: new Set() });
    expect(r.files[0]!.error).toMatch(/2018=100/);
    await expect(dosCpiRentFetcher({ apiBase: base }).fetch({ http: http(500), now, knownHashes: new Set() })).rejects.toThrow(/answered 500/);
    await expect(dosCpiRentFetcher({ apiBase: undefined }).fetch({ http: http(), now, knownHashes: new Set() })).rejects.toThrow(/OFFICIAL_DOS_PXWEB_URL/);
  });
});
