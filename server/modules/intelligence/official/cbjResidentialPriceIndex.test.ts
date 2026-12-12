import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cbjRpiFetcher, parseCbjRpi, parseCbjRpiSheets } from "./fetchers/cbjResidentialPriceIndex";
import { validateStatsCsv } from "./importService";
import { STATS_COLUMNS } from "./schema";
import { readXlsx, type Sheet } from "./xlsx";

/**
 * The CBJ residential price index fetcher on the real workbook (fixtures/cbj-residential-price-index.xlsx, Last-Modified
 * 2026-11-04). The expected figures are the workbook's own. Its list page was not sampled; the list-page step is the same
 * code as the CBJ rate fetcher's, tested there on the real bulletin page.
 */
const xlsx = readFileSync(path.join(__dirname, "fixtures/cbj-residential-price-index.xlsx"));
const fileUrl = "https://www.cbj.gov.jo/ebv4.0/root_storage/ar/eb_list_page/%D9%85%D8%A4%D8%B4%D8%B1_%D8%A3%D8%B3%D8%B9%D8%A7%D8%B1_%D8%A7%D9%84%D8%A7%D8%B5%D9%88%D9%84_%D8%A7%D9%84%D8%B9%D9%82%D8%A7%D8%B1%D9%8A%D8%A9_%D8%A7%D9%84%D8%B3%D9%83%D9%86%D9%8A%D8%A9_%D9%81%D9%8A_%D8%A7%D9%84%D9%85%D9%85%D9%84%D9%83%D8%A9.xlsx";
const ctx = { url: fileUrl, publishedAt: "2026-11-04", collectedAt: "2026-12-12", now: new Date("2026-12-12T00:00:00Z") };
const csvOf = (rows: Record<string, string>[]) => [STATS_COLUMNS.join(","), ...rows.map((r) => STATS_COLUMNS.map((c) => `"${(r[c] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
const sheets = readXlsx(xlsx);
const edit = (fn: (rows: Sheet["rows"]) => void): Sheet[] => sheets.map((s) => { const rows = s.rows.map((r) => [...r]); fn(rows); return { ...s, rows }; });
const rowOf = (rows: Sheet["rows"], period: number | RegExp) => rows.findIndex((r) => (typeof period === "number" ? r[1] === period : typeof r[1] === "string" && period.test(r[1])));
const OCT_2026 = 46296;
const AUG_2024 = 45505;

describe("CBJ residential price index parser (real workbook)", () => {
  const rows = parseCbjRpi(xlsx, ctx);
  const v = (ptype: string, geography: string, type: string, start: string) => rows.find((r) => r.period_type === ptype && r.geography === geography && r.property_type === type && r.period_start === start)?.value;
  it("reads nine series: 46 months (January 2023 to October 2026) and 3 whole years", () => {
    expect(rows.filter((r) => r.period_type === "month")).toHaveLength(46 * 9);
    expect(rows.filter((r) => r.period_type === "year")).toHaveLength(3 * 9);
    expect(new Set(rows.map((r) => `${r.geography_level}/${r.geography}/${r.property_type}`))).toEqual(new Set([
      "country/Jordan/all", "country/Jordan/apartment", "country/Jordan/house",
      "governorate/Amman/apartment", "governorate/Irbid/apartment", "governorate/Zarqa/apartment", "governorate_group/Other governorates/apartment",
      "governorate/Amman/house", "governorate_group/Other governorates/house",
    ]));
  });
  it("October 2026 as published", () => {
    expect(v("month", "Jordan", "all", "2026-10-01")).toBe("102.577749");
    expect(v("month", "Amman", "apartment", "2026-10-01")).toBe("102.178168");
    expect(v("month", "Irbid", "apartment", "2026-10-01")).toBe("102.876549");
    expect(v("month", "Zarqa", "apartment", "2026-10-01")).toBe("104.984192");
    expect(v("month", "Other governorates", "apartment", "2026-10-01")).toBe("99.001962");
    expect(v("month", "Amman", "house", "2026-10-01")).toBe("102.814105");
    expect(v("month", "Other governorates", "house", "2026-10-01")).toBe("105.420918");
  });
  it("whole years, the base year 2023 at 100; dated rows count by month only (June 2025 is dated the 2nd)", () => {
    expect(v("year", "Jordan", "all", "2023-01-01")).toBe("100");
    expect(v("year", "Jordan", "all", "2025-01-01")).toBe("106.40128");
    expect(rows.find((r) => r.period_type === "year")).toMatchObject({ period_start: "2023-01-01", period_end: "2023-12-31" });
    expect(v("month", "Jordan", "all", "2025-06-01")).toBe("106.054254");
  });
  it("every row passes the upload validation as a T3 row of the CBJ_RPI source, unit 2023=100", () => {
    const { rows: ok, report } = validateStatsCsv(csvOf(rows));
    expect(report.invalid).toEqual([]);
    expect(ok).toHaveLength(441);
    expect(new Set(rows.map((r) => `${r.source_code}/${r.unit}/${r.metric_code}`))).toEqual(new Set(["CBJ_RPI/index_2023_100/residential_price_index"]));
  });
  it("refuses a workbook that does not reconcile or whose columns cannot be told", () => {
    // Amman apartments and the houses group swapped in August 2024 (108.87 / 114.32): the apartments group no longer sits near
    // its members' weighted mean. (Columns with close values are told apart by their headers, checked below, not by this.)
    const swapped = edit((r) => { const row = r[rowOf(r, AUG_2024)]!; [row[4], row[8]] = [row[8]!, row[4]!]; });
    expect(() => parseCbjRpiSheets(swapped, ctx)).toThrow(/does not reconcile: 2024-08 apt is 107.87, its members' weighted mean 112.01/);
    const yearOff = edit((r) => { r[rowOf(r, 2024)]![2] = 104; });
    expect(() => parseCbjRpiSheets(yearOff, ctx)).toThrow(/does not reconcile: all 2024 is 104.000, its months average 105.548/);
    const weights = edit((r) => { r[rowOf(r, /2025[\s\S]*Relative/)]![5] = 0.2; });
    expect(() => parseCbjRpiSheets(weights, ctx)).toThrow(/does not reconcile: weights of apt_amman \+ apt_irbid/);
    const base = edit((r) => { r[rowOf(r, 2023)]![9] = 101; });
    expect(() => parseCbjRpiSheets(base, ctx)).toThrow(/house_amman 2023 is 101, not 100/);
    const header = edit((r) => { for (const row of r) row.forEach((c, i) => { if (typeof c === "string" && /Irbid Apartments/.test(c)) row[i] = "شقق اربد"; }); });
    expect(() => parseCbjRpiSheets(header, ctx)).toThrow(/column "\^Irbid Apartments\$" not found/);
    const twice = edit((r) => { r[rowOf(r, OCT_2026)]![1] = OCT_2026 - 20; });
    expect(() => parseCbjRpiSheets(twice, ctx)).toThrow(/month 2026-09 twice/);
    expect(() => parseCbjRpi(xlsx, { ...ctx, now: new Date("2026-09-15T00:00:00Z") })).toThrow(/a month after today: 2026-10/);
  });
});

describe("CBJ residential price index fetcher", () => {
  const listUrl = "https://www.cbj.gov.jo/AR/List/rpi";
  const page = `<a class='DownloadLink' target='_blank' href='/ebv4.0/root_storage/ar/eb_list_page/مؤشر_أسعار_الاصول_العقارية_السكنية_في_المملكة.xlsx' id='1'></a>`;
  const http = (pages: Record<string, { status: number; body: Buffer; lastModified?: string }>) => ({
    async get(u: string) {
      const p = pages[u] ?? { status: 404, body: Buffer.alloc(0) };
      return { status: p.status, bytes: p.body, text: () => p.body.toString("utf8"), header: (n: string) => (n === "last-modified" ? (p.lastModified ?? null) : null) };
    },
  });
  it("finds the workbook by its file name on the list page; published_at is the file's Last-Modified date", async () => {
    const r = await cbjRpiFetcher({ listUrl }).fetch({
      http: http({ [listUrl]: { status: 200, body: Buffer.from(page) }, [fileUrl]: { status: 200, body: xlsx, lastModified: "Wed, 04 Nov 2026 11:52:34 GMT" } }),
      now: new Date("2026-12-12T00:00:00Z"),
      knownHashes: new Set(),
    });
    expect(r.files[0]!.url).toBe(fileUrl);
    expect(r.files[0]!.records).toHaveLength(441);
    expect(new Set(r.files[0]!.records!.map((x) => x.published_at))).toEqual(new Set(["2026-11-04"]));
    await expect(cbjRpiFetcher({ listUrl: undefined }).fetch({ http: http({}), now: new Date(), knownHashes: new Set() })).rejects.toThrow(/OFFICIAL_CBJ_RPI_URL/);
  });
});
