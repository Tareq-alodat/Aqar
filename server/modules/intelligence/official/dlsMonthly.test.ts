import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkReconciles, detectPeriod, dlsMonthlyFetcher, httpDate, parseDlsText, toWesternDigits } from "./fetchers/dlsMonthly";
import { validateStatsCsv } from "./importService";
import { STATS_COLUMNS } from "./schema";

/**
 * The DLS parser on an excerpt of the real August 2024 report's `pdftotext -layout` output (fixtures/dls-monthly-6920-excerpt.txt:
 * the title and tables 3 to 5, bidi marks kept), so these tests run without poppler; dlsMonthly.real.test.ts reads the PDF itself.
 */
const text = readFileSync(path.join(__dirname, "fixtures/dls-monthly-6920-excerpt.txt"), "utf8");
/** The same text without the bidi marks, for the edits below. */
const plain = text.replace(/[\u200e\u200f\u202a-\u202e]/g, "");
const ctx = { url: "https://portal.jordan.gov.jo/OD/files/6920.pdf", publishedAt: "2024-09-09", collectedAt: "2026-12-12" };
const pick = (rows: Record<string, string>[], geography: string, type: string, ptype: string) =>
  Number(rows.find((r) => r.geography === geography && r.property_type === type && r.period_type === ptype)!.value);

describe("DLS monthly parser (real report excerpt)", () => {
  const rows = parseDlsText(text, ctx);
  it("finds the report month", () => {
    expect(detectPeriod(text)).toEqual({ year: 2024, month: 8 });
    expect(detectPeriod("August 2024 report")).toEqual({ year: 2024, month: 8 });
    expect(detectPeriod("no date here")).toBeNull();
  });
  it("takes the first month MENTIONED with its year, not the first in calendar order (regression)", () => {
    // the report month, then a year-to-date range that names January: August, not January.
    expect(detectPeriod("التقرير الشهري لشهر آب 2024\nمنذ بداية العام (كانون الثاني - آب)")).toEqual({ year: 2024, month: 8 });
    // a range BEFORE the title month, without a year: the month that carries the year wins.
    expect(detectPeriod("الفترة (كانون الثاني - آب)\nتقرير شهر آب 2024")).toEqual({ year: 2024, month: 8 });
    // the English verb "may" is not May.
    expect(detectPeriod("Monthly report August 2024. Figures may change.")).toEqual({ year: 2024, month: 8 });
    expect(detectPeriod("Figures may change. Report for August 2024")).toEqual({ year: 2024, month: 8 });
    // "اب" without the madda, as a word; never the end of another word ("الكتاب").
    expect(detectPeriod("التقرير الشهري لشهر اب 2024")).toEqual({ year: 2024, month: 8 });
    expect(detectPeriod("الكتاب السنوي 2024")).toBeNull();
    // "آب/أغسطس 2024", Arabic-Indic digits, and the two-word Levantine names.
    expect(detectPeriod("تقرير شهر آب/أغسطس ٢٠٢٤")).toEqual({ year: 2024, month: 8 });
    expect(detectPeriod("تقرير شهر تشرين الثاني 2023")).toEqual({ year: 2023, month: 11 });
    expect(detectPeriod("تقرير شهر كانون الأول 2023 مقارنة مع تشرين الثاني")).toEqual({ year: 2023, month: 12 });
    // the real title: "لشهر آب من عام 2024" (and "من عامي" in table titles), and the English "August of 2024".
    expect(detectPeriod("حركة تداوالت سوق العق ار لشهر آب من عام 2024")).toEqual({ year: 2024, month: 8 });
    expect(detectPeriod("Report for August of 2024")).toEqual({ year: 2024, month: 8 });
    // no "month year" pair: the first month mentioned with the first year.
    expect(detectPeriod("التقرير الشهري 2024 لشهر حزيران")).toEqual({ year: 2024, month: 6 });
  });
  it("year to date: Amman 15,558 apartments / 21,501 land; other governorates 8,105 / 53,622", () => {
    expect(pick(rows, "Amman", "apartment", "ytd")).toBe(15558);
    expect(pick(rows, "Amman", "land", "ytd")).toBe(21501);
    expect(pick(rows, "Other governorates", "apartment", "ytd")).toBe(8105);
    expect(pick(rows, "Other governorates", "land", "ytd")).toBe(53622);
  });
  it("the month: Amman 2,672 / 3,507; others 1,356 / 8,445", () => {
    expect(pick(rows, "Amman", "apartment", "month")).toBe(2672);
    expect(pick(rows, "Amman", "land", "month")).toBe(3507);
    expect(pick(rows, "Other governorates", "apartment", "month")).toBe(1356);
    expect(pick(rows, "Other governorates", "land", "month")).toBe(8445);
  });
  it("apartments by size band: 7,087 / 6,378 / 10,198", () => {
    expect(pick(rows, "Jordan", "apartment_lt120m2", "ytd")).toBe(7087);
    expect(pick(rows, "Jordan", "apartment_120_150m2", "ytd")).toBe(6378);
    expect(pick(rows, "Jordan", "apartment_gt150m2", "ytd")).toBe(10198);
  });
  it("uses the same period dates as the seed (ytd from 1 January, month from the 1st to the last day)", () => {
    const ytd = rows.find((r) => r.period_type === "ytd")!;
    expect([ytd.period_start, ytd.period_end]).toEqual(["2024-01-01", "2024-08-31"]);
    const month = rows.find((r) => r.period_type === "month")!;
    expect([month.period_start, month.period_end]).toEqual(["2024-08-01", "2024-08-31"]);
  });
  it("every parsed row passes the same validation as an upload, as pending official_pdf T3 rows", () => {
    const csv = [STATS_COLUMNS.join(","), ...rows.map((r) => STATS_COLUMNS.map((c) => `"${r[c] ?? ""}"`).join(","))].join("\n");
    const { report, rows: ok } = validateStatsCsv(csv);
    expect(report.invalid).toEqual([]);
    expect(ok).toHaveLength(11);
    expect(new Set(ok.map((o) => `${o.row.source_kind}/${o.row.verification_tier}`))).toEqual(new Set(["official_pdf/T3"]));
  });
  it("Arabic-Indic digits are read", () => {
    expect(toWesternDigits("١٥٬٥٥٨")).toBe("15,558");
  });
  it("reads the text with or without the bidi marks", () => {
    expect(parseDlsText(plain, ctx)).toEqual(rows);
  });
  it("throws (so nothing is written) when a row, a table or the month is missing", () => {
    const drop = (re: RegExp) => plain.split("\n").filter((l) => !re.test(l)).join("\n");
    expect(() => parseDlsText(drop(/باقي محافظات|All Other Gov/), ctx)).toThrow(/governorate row not found in table 3: other governorates/);
    expect(() => parseDlsText(drop(/^\s*-8\s+-2\s+53,622/), ctx)).toThrow(/governorate row not found or incomplete in table 3/);
    expect(() => parseDlsText(drop(/^\s*10,198\s+6,378\s+7,087\s+2024/), ctx)).toThrow(/apartment size row not found: table 5, 2024/);
    expect(() => parseDlsText(drop(/Table No\. \(4\)|جدول رقم \( :\)4/), ctx)).toThrow(/table 4 not found/);
    expect(() => parseDlsText(plain.replace(/20\d\d/g, ""), ctx)).toThrow(/report month/);
  });
  it("refuses a table that does not reconcile or whose columns are misread", () => {
    // lands and apartments swapped on the Amman row of table 3: Amman + others no longer equal the sub total.
    const swappedCells = plain.replace(/(-1\s+)21,501(\s+)15,558/, "$115,558$221,501");
    expect(() => parseDlsText(swappedCells, ctx)).toThrow(/does not reconcile: table 3 Amman \+ other governorates ≠ sub total/);
    // the year header of table 3 read the other way round: the 2023 columns would be taken; the size bands catch it.
    // (one of its two year headers swapped: they disagree, refused; both swapped: the size bands catch it.)
    const oneYearHeader = plain.replace(/^(\s+)2024(\s+)2023(\s*)$/m, "$12023$22024$3");
    expect(() => parseDlsText(oneYearHeader, ctx)).toThrow(/table 3: the year headers disagree/);
    const swappedYears = oneYearHeader.replace(/2024 \/(.*?)2023 \//, "2023 /$12024 /");
    expect(() => parseDlsText(swappedYears, ctx)).toThrow(/size bands add up to 23663, governorates to 24037/);
    // the "Lands / Apartments" header of table 3 read the other way round: apartments would be lands.
    // (one pair swapped: the header is not in one order, refused; every pair swapped: the size bands catch it.)
    const onePair = plain.replace(/^(Lands\s+Apartments\s+)Lands(\s+)Apartments/m, "$1Apartments$2Lands");
    expect(() => parseDlsText(onePair, ctx)).toThrow(/table 3: the "Lands \/ Apartments" header is not in one order/);
    const swappedTypes = plain.replace(/^Lands\s+Apartments\s+Lands\s+Apartments\s+Lands\s+Apartments\s*$/m, (l) => l.replace(/Lands|Apartments/g, (w) => (w === "Lands" ? "Apartments" : "Lands")));
    // (others: 8,105 "land" year to date < 8,445 that month.)
    expect(() => parseDlsText(swappedTypes, ctx)).toThrow(/does not reconcile: Other governorates land year to date \(8105\) < the month \(8445\)/);
    // year to date below the month: refused.
    const low = rows.map((r) => (r.geography === "Amman" && r.property_type === "apartment" && r.period_type === "ytd" ? { ...r, value: "100" } : r));
    expect(() => checkReconciles(low)).toThrow(/does not reconcile: Amman apartment year to date \(100\) < the month \(2672\)/);
    // the real numbers reconcile: 7,087 + 6,378 + 10,198 = 23,663 = 15,558 + 8,105.
    expect(() => checkReconciles(rows)).not.toThrow();
  });
});

describe("DLS fetcher", () => {
  const http = (pages: Record<string, { status: number; body: Buffer; lastModified?: string }>) => ({
    async get(url: string) {
      const p = pages[url] ?? { status: 404, body: Buffer.alloc(0) };
      return { status: p.status, bytes: p.body, text: () => p.body.toString("utf8"), header: (n: string) => (n === "last-modified" ? (p.lastModified ?? null) : null) };
    },
  });
  const listing = "https://portal.jordan.gov.jo/OD/list";
  const pdf = Buffer.from("%PDF-1.4 fake");
  const pages = {
    [listing]: { status: 200, body: Buffer.from('<a href="/OD/files/6920.pdf">آب 2024</a> <a href="/OD/files/6920.pdf">again</a>') },
    "https://portal.jordan.gov.jo/OD/files/6920.pdf": { status: 200, body: pdf, lastModified: "Mon, 09 Sep 2024 08:30:00 GMT" },
  };
  it("downloads a new report, keeps the original and returns validated-shape rows", async () => {
    const f = dlsMonthlyFetcher({ listingUrl: listing, extract: async () => text });
    const r = await f.fetch({ http: http(pages), now: new Date("2026-12-12T00:00:00Z"), knownHashes: new Set() });
    expect(r.files).toHaveLength(1);
    expect(r.files[0]!.bytes).toEqual(pdf);
    expect(r.files[0]!.records).toHaveLength(11);
    // published_at is the report file's own date (Last-Modified), collected_at the fetch date.
    expect(new Set(r.files[0]!.records!.map((x) => x.published_at))).toEqual(new Set(["2024-09-09"]));
    expect(new Set(r.files[0]!.records!.map((x) => x.collected_at))).toEqual(new Set(["2026-12-12"]));
  });
  it("without a Last-Modified header, published_at is empty, never the fetch date", async () => {
    const p2 = { ...pages, "https://portal.jordan.gov.jo/OD/files/6920.pdf": { status: 200, body: pdf } };
    const r = await dlsMonthlyFetcher({ listingUrl: listing, extract: async () => text }).fetch({ http: http(p2), now: new Date("2026-12-12T00:00:00Z"), knownHashes: new Set() });
    expect(new Set(r.files[0]!.records!.map((x) => x.published_at))).toEqual(new Set([""]));
    expect(httpDate("not a date")).toBe("");
  });
  it("several reports: each file carries its own rows; one unreadable file comes back with its error and does not stop the others", async () => {
    const old = Buffer.from("%PDF-1.4 old layout");
    const gone = "https://portal.jordan.gov.jo/OD/files/6000.pdf";
    const many = {
      [listing]: { status: 200, body: Buffer.from('<a href="/OD/files/6920.pdf">a</a> <a href="/OD/files/5000.pdf">b</a> <a href="/OD/files/6000.pdf">c</a>') },
      "https://portal.jordan.gov.jo/OD/files/6920.pdf": { status: 200, body: pdf },
      "https://portal.jordan.gov.jo/OD/files/5000.pdf": { status: 200, body: old },
      [gone]: { status: 500, body: Buffer.alloc(0) },
    };
    const extract = async (b: Buffer) => (b.equals(old) ? "an older report with another layout, 2019" : text);
    const r = await dlsMonthlyFetcher({ listingUrl: listing, extract }).fetch({ http: http(many), now: new Date(), knownHashes: new Set() });
    expect(r.files.map((f) => [f.url.split("/").at(-1), f.records?.length ?? 0, f.error ? "error" : "ok"])).toEqual([
      ["6920.pdf", 11, "ok"],
      ["5000.pdf", 0, "error"],
      ["6000.pdf", 0, "error"],
    ]);
    expect(r.files[1]!.error).toMatch(/report month|governorate row/);
    expect(r.files[2]!.error).toMatch(/answered 500/);
  });
  it("skips a file whose hash was already stored", async () => {
    const { createHash } = await import("node:crypto");
    const f = dlsMonthlyFetcher({ listingUrl: listing, extract: async () => text });
    const r = await f.fetch({ http: http(pages), now: new Date(), knownHashes: new Set([createHash("sha256").update(pdf).digest("hex")]) });
    expect(r.files).toHaveLength(0);
  });
  it("fails clearly when the listing is unreachable, has no links or the setting is missing", async () => {
    const ctx2 = { http: http({}), now: new Date(), knownHashes: new Set<string>() };
    await expect(dlsMonthlyFetcher({ listingUrl: listing }).fetch(ctx2)).rejects.toThrow(/answered 404/);
    await expect(dlsMonthlyFetcher({ listingUrl: listing }).fetch({ ...ctx2, http: http({ [listing]: { status: 200, body: Buffer.from("<html></html>") } }) })).rejects.toThrow(/no report links/);
    await expect(dlsMonthlyFetcher({ listingUrl: undefined }).fetch(ctx2)).rejects.toThrow(/OFFICIAL_DLS_LISTING_URL/);
  });
});
