import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { detectPeriod, dlsMonthlyFetcher, parseDlsText, toWesternDigits } from "./fetchers/dlsMonthly";
import { validateStatsCsv } from "./importService";
import { STATS_COLUMNS } from "./schema";

/**
 * The DLS parser on a SYNTHETIC text fixture in the assumed layout (fixtures/dls-monthly-synthetic.txt). The numbers are
 * those of the August 2024 report (docs/intelligence/seed); the layout is not verified against the real PDF, which is what
 * dlsMonthly.real.test.ts does when fixtures/6920.pdf is present.
 */
const text = readFileSync(path.join(__dirname, "fixtures/dls-monthly-synthetic.txt"), "utf8");
const ctx = { url: "https://portal.jordan.gov.jo/OD/files/6920.pdf", publishedAt: "2024-09-09", collectedAt: "2026-12-12" };
const pick = (rows: Record<string, string>[], geography: string, type: string, ptype: string) =>
  Number(rows.find((r) => r.geography === geography && r.property_type === type && r.period_type === ptype)!.value);

describe("DLS monthly parser (synthetic fixture)", () => {
  const rows = parseDlsText(text, ctx);
  it("finds the report month", () => {
    expect(detectPeriod(text)).toEqual({ year: 2024, month: 8 });
    expect(detectPeriod("August 2024 report")).toEqual({ year: 2024, month: 8 });
    expect(detectPeriod("no date here")).toBeNull();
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
  it("throws (so nothing is written) when a row or the month is missing", () => {
    expect(() => parseDlsText(text.replace(/^باقي المحافظات.*$/m, ""), ctx)).toThrow(/governorate row/);
    expect(() => parseDlsText(text.replace(/^أكثر من 150.*$/m, ""), ctx)).toThrow(/apartment size row/);
    expect(() => parseDlsText(text.replace(/آب 2024/, "").replace(/2024/g, ""), ctx)).toThrow(/report month/);
  });
});

describe("DLS fetcher", () => {
  const http = (pages: Record<string, { status: number; body: Buffer }>) => ({
    async get(url: string) {
      const p = pages[url] ?? { status: 404, body: Buffer.alloc(0) };
      return { status: p.status, bytes: p.body, text: () => p.body.toString("utf8") };
    },
  });
  const listing = "https://portal.jordan.gov.jo/OD/list";
  const pdf = Buffer.from("%PDF-1.4 fake");
  const pages = {
    [listing]: { status: 200, body: Buffer.from('<a href="/OD/files/6920.pdf">آب 2024</a> <a href="/OD/files/6920.pdf">again</a>') },
    "https://portal.jordan.gov.jo/OD/files/6920.pdf": { status: 200, body: pdf },
  };
  it("downloads a new report, keeps the original and returns validated-shape rows", async () => {
    const f = dlsMonthlyFetcher({ listingUrl: listing, extract: async () => text });
    const r = await f.fetch({ http: http(pages), now: new Date("2026-12-12T00:00:00Z"), knownHashes: new Set() });
    expect(r.files).toHaveLength(1);
    expect(r.files[0]!.bytes).toEqual(pdf);
    expect(r.records).toHaveLength(11);
  });
  it("skips a file whose hash was already stored", async () => {
    const { createHash } = await import("node:crypto");
    const f = dlsMonthlyFetcher({ listingUrl: listing, extract: async () => text });
    const r = await f.fetch({ http: http(pages), now: new Date(), knownHashes: new Set([createHash("sha256").update(pdf).digest("hex")]) });
    expect(r.files).toHaveLength(0);
    expect(r.records).toHaveLength(0);
  });
  it("fails clearly when the listing is unreachable, has no links or the setting is missing", async () => {
    const ctx2 = { http: http({}), now: new Date(), knownHashes: new Set<string>() };
    await expect(dlsMonthlyFetcher({ listingUrl: listing }).fetch(ctx2)).rejects.toThrow(/answered 404/);
    await expect(dlsMonthlyFetcher({ listingUrl: listing }).fetch({ ...ctx2, http: http({ [listing]: { status: 200, body: Buffer.from("<html></html>") } }) })).rejects.toThrow(/no report links/);
    await expect(dlsMonthlyFetcher({ listingUrl: undefined }).fetch(ctx2)).rejects.toThrow(/OFFICIAL_DLS_LISTING_URL/);
  });
});
