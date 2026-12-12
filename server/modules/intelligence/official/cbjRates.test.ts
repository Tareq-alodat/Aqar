import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cbjRatesFetcher, parseCbjRates, parseCbjRatesSheets } from "./fetchers/cbjRates";
import { validateStatsCsv } from "./importService";
import { STATS_COLUMNS } from "./schema";
import { readXlsx, type Sheet } from "./xlsx";

/**
 * The CBJ lending-rate fetcher on the real bulletin workbook (fixtures/cbj-deposit-companies.xlsx, "إحصاءات شركات الإيداع",
 * Last-Modified 2026-12-07) and the real list page's download links (fixtures/cbj-bulletin-page-excerpt.html).
 * The CBJ publishes no housing-loan rate: this is the rate on all loans and advances, never labelled as housing.
 */
const xlsx = readFileSync(path.join(__dirname, "fixtures/cbj-deposit-companies.xlsx"));
const page = readFileSync(path.join(__dirname, "fixtures/cbj-bulletin-page-excerpt.html"), "utf8");
const listUrl = "https://www.cbj.gov.jo/AR/List/%D8%A7%D9%84%D9%86%D8%B4%D8%B1%D8%A9_%D8%A7%D9%84%D8%A7%D8%AD%D8%B5%D8%A7%D8%A6%D9%8A%D8%A9_%D8%A7%D9%84%D8%B4%D9%87%D8%B1%D9%8A%D8%A9";
const fileUrl = "https://www.cbj.gov.jo/ebv4.0/root_storage/ar/eb_list_page/%D8%A5%D8%AD%D8%B5%D8%A7%D8%A1%D8%A7%D8%AA_%D8%B4%D8%B1%D9%83%D8%A7%D8%AA_%D8%A7%D9%84%D8%A5%D9%8A%D8%AF%D8%A7%D8%B9-8.xlsx";
const ctx = { url: fileUrl, publishedAt: "2026-12-07", collectedAt: "2026-12-12", now: new Date("2026-12-12T00:00:00Z") };
const csvOf = (rows: Record<string, string>[]) => [STATS_COLUMNS.join(","), ...rows.map((r) => STATS_COLUMNS.map((c) => `"${(r[c] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
const sheets = readXlsx(xlsx);
/** A copy of the real sheets with one change to the rate sheet's rows. */
const editRates = (fn: (rows: Sheet["rows"]) => void): Sheet[] =>
  sheets.map((s) => (s.name === "37" ? (() => { const rows = s.rows.map((r) => [...r]); fn(rows); return { ...s, rows }; })() : s));
const rowOf = (rows: Sheet["rows"], period: number) => rows.findIndex((r) => r[1] === period);

describe("CBJ loans-and-advances rate parser (real workbook)", () => {
  const rows = parseCbjRates(xlsx, ctx);
  const v = (start: string) => rows.find((r) => r.period_start === start)?.value;
  it("reads the monthly rate on loans and advances, January 2018 to October 2026", () => {
    expect(rows).toHaveLength(106);
    expect(rows[0]!.period_start).toBe("2018-01-01");
    expect(v("2026-10-01")).toBe("7.38");
    expect(v("2026-09-01")).toBe("7.35");
    expect(v("2025-12-01")).toBe("7.94");
  });
  it("only the month of a date counts (the April 2026 row is dated the 28th)", () => {
    expect(rows.find((r) => r.period_start === "2026-04-01")).toMatchObject({ period_end: "2026-04-30", value: "7.56" });
  });
  it("is labelled as the rate on all loans, never as a housing rate", () => {
    const r = rows[0]!;
    expect(r.metric_code).toBe("loans_advances_rate");
    expect(r.metric_code).not.toMatch(/housing/);
    expect(r.metric_en).toMatch(/all loans, not housing/);
    expect(r.metric_ar).toMatch(/ليس السكنية/);
    expect(r).toMatchObject({ unit: "percent", source_kind: "official_site", published_at: "2026-12-07", collected_at: "2026-12-12" });
  });
  it("every row passes the upload validation as a T3 row", () => {
    const { rows: ok, report } = validateStatsCsv(csvOf(rows));
    expect(report.invalid).toEqual([]);
    expect(ok).toHaveLength(106);
  });
  it("refuses a sheet that does not reconcile or cannot be read", () => {
    // the 2025 year row must equal its December.
    const yearOff = editRates((r) => { r[rowOf(r, 2025)]![6] = 8.5; });
    expect(() => parseCbjRatesSheets(yearOff, ctx)).toThrow(/does not reconcile: 2025 is 8.5, its December 7.94/);
    // the column header gone.
    const noHeader = editRates((r) => { for (const row of r) row.forEach((c, i) => { if (typeof c === "string" && /Loans and Advances/.test(c)) row[i] = "قروض وسلف"; }); });
    expect(() => parseCbjRatesSheets(noHeader, ctx)).toThrow(/column "Loans and Advances" not found/);
    // a footnote in a value cell.
    const starred = editRates((r) => { r[rowOf(r, 46296)]![6] = "7.38*"; });
    expect(() => parseCbjRatesSheets(starred, ctx)).toThrow(/rate "7.38\*" is not a number/);
    expect(() => parseCbjRatesSheets(sheets.filter((s) => s.name !== "37"), ctx)).toThrow(/sheet: found 0, expected 1/);
    expect(() => parseCbjRates(xlsx, { ...ctx, now: new Date("2026-09-15T00:00:00Z") })).toThrow(/a month after today: 2026-10/);
    expect(() => parseCbjRates(Buffer.from("not a workbook"), ctx)).toThrow(/not an xlsx file/);
  });
});

describe("CBJ loans-and-advances rate fetcher", () => {
  const now = new Date("2026-12-12T00:00:00Z");
  const http = (pages: Record<string, { status: number; body: Buffer; lastModified?: string }>) => ({
    gets: [] as string[],
    async get(u: string) {
      this.gets.push(u);
      const p = pages[u] ?? { status: 404, body: Buffer.alloc(0) };
      return { status: p.status, bytes: p.body, text: () => p.body.toString("utf8"), header: (n: string) => (n === "last-modified" ? (p.lastModified ?? null) : null) };
    },
  });
  const pages = { [listUrl]: { status: 200, body: Buffer.from(page) }, [fileUrl]: { status: 200, body: xlsx, lastModified: "Mon, 07 Dec 2026 07:48:40 GMT" } };
  it("picks the deposit-companies workbook among the 13 on the list page and returns its rows", async () => {
    const h = http(pages);
    const r = await cbjRatesFetcher({ listUrl }).fetch({ http: h, now, knownHashes: new Set() });
    expect(h.gets).toEqual([listUrl, fileUrl]);
    expect(r.files).toHaveLength(1);
    expect(r.files[0]).toMatchObject({ url: fileUrl, extension: "xlsx" });
    expect(r.files[0]!.records).toHaveLength(106);
    expect(new Set(r.files[0]!.records!.map((x) => x.published_at))).toEqual(new Set(["2026-12-07"]));
  });
  it("skips a workbook already stored; fails when the page or the workbook link is missing", async () => {
    const { createHash } = await import("node:crypto");
    const known = new Set([createHash("sha256").update(xlsx).digest("hex")]);
    expect((await cbjRatesFetcher({ listUrl }).fetch({ http: http(pages), now, knownHashes: known })).files).toHaveLength(0);
    const noLink = { ...pages, [listUrl]: { status: 200, body: Buffer.from(page.replace(/إحصاءات_شركات_الإيداع/g, "x")) } };
    await expect(cbjRatesFetcher({ listUrl }).fetch({ http: http(noLink), now, knownHashes: new Set() })).rejects.toThrow(/no workbook matching/);
    await expect(cbjRatesFetcher({ listUrl }).fetch({ http: http({}), now, knownHashes: new Set() })).rejects.toThrow(/answered 404/);
    await expect(cbjRatesFetcher({ listUrl: undefined }).fetch({ http: http({}), now, knownHashes: new Set() })).rejects.toThrow(/OFFICIAL_CBJ_BULLETIN_URL/);
  });
  it("a workbook that cannot be downloaded or read comes back as a skipped file with its reason", async () => {
    const broken = { ...pages, [fileUrl]: { status: 200, body: Buffer.from("<html>Expired</html>") } };
    const r = await cbjRatesFetcher({ listUrl }).fetch({ http: http(broken), now, knownHashes: new Set() });
    expect(r.files[0]!.error).toMatch(/not an xlsx file/);
    const gone = await cbjRatesFetcher({ listUrl }).fetch({ http: http({ [listUrl]: pages[listUrl]! }), now, knownHashes: new Set() });
    expect(gone.files[0]!.error).toMatch(/answered 404/);
  });
});
