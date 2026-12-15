import type { Fetcher, FetchResult } from "../ingest";
import { cellText, excelSerialDate, readXlsx, type Cell, type Sheet } from "../xlsx";
import { monthSpan, num6, statRecord, yearSpan, type StatRecord } from "./common";
import { fetchCbjWorkbook, type WorkbookCtx } from "./cbjRates";

/**
 * CBJ residential property price index (SPEC §40.15; added as its own source, owner's decision 2026-12-12): monthly,
 * 2023=100, apartments in Amman, Irbid, Zarqa and the other governorates, houses in Amman and the other governorates, with
 * the apartments, houses and overall indices. It is the CBJ's own index, not the DLS index on opendata.gov.jo (DLS_REPI).
 *
 * Read from the real workbook (fixtures/cbj-residential-price-index.xlsx, published 2026-11-04): one sheet; the columns
 * are told by their English headers ("Amman Apartments", …; the overall index under "Residential Property Price Index in
 * the Kingdom", the two groups under "Apartments Price Index" / "Houses Price Index"); rows are whole years (the yearly
 * average), "Relative Importance" weight rows per year, and months as Excel date serials (not always the 1st: only the
 * month counts). The whole index is marked preliminary ("*").
 */

export const CBJ_RPI_SOURCE = "CBJ_RPI";
export const RPI_FILE = /مؤشر_أسعار_الاصول_العقارية_السكنية/u;

const PUBLISHER = "البنك المركزي الأردني";
const NOTE = "رقم رسمي من مؤشر أسعار الأصول العقارية السكنية للبنك المركزي، أولي (جلب آلي، بانتظار الاعتماد)";

interface Series { key: string; header: RegExp; level: string; geography: string; type: string; ar: string }
/** The nine series, each found by its header. `group` members must add up (by weight) to their group. */
const SERIES: Series[] = [
  { key: "all", header: /^Residential Property Price Index in the Kingdom$/i, level: "country", geography: "Jordan", type: "all", ar: "المملكة" },
  { key: "apt", header: /^Apartments Price Index$/i, level: "country", geography: "Jordan", type: "apartment", ar: "شقق المملكة" },
  { key: "apt_amman", header: /^Amman Apartments$/i, level: "governorate", geography: "Amman", type: "apartment", ar: "شقق عمان" },
  { key: "apt_irbid", header: /^Irbid Apartments$/i, level: "governorate", geography: "Irbid", type: "apartment", ar: "شقق إربد" },
  { key: "apt_zarqa", header: /^Zarqa Apartments$/i, level: "governorate", geography: "Zarqa", type: "apartment", ar: "شقق الزرقاء" },
  { key: "apt_other", header: /^Other Governorates Apartments$/i, level: "governorate_group", geography: "Other governorates", type: "apartment", ar: "شقق المحافظات الأخرى" },
  { key: "house", header: /^Houses Price Index$/i, level: "country", geography: "Jordan", type: "house", ar: "منازل المملكة" },
  { key: "house_amman", header: /^Amman Houses$/i, level: "governorate", geography: "Amman", type: "house", ar: "منازل عمان" },
  { key: "house_other", header: /^Other Governorates Houses$/i, level: "governorate_group", geography: "Other governorates", type: "house", ar: "منازل المحافظات الأخرى" },
];
const GROUPS: Array<[string, string[]]> = [["apt", ["apt_amman", "apt_irbid", "apt_zarqa", "apt_other"]], ["house", ["house_amman", "house_other"]], ["all", ["apt", "house"]]];
/** How far a group may sit from the weighted mean of its members (index points): the index is chained, so not exact (≤ 0.25 in the real table). */
const GROUP_TOLERANCE = 1;

/** The English part of a bilingual header cell ("الرقم القياسي لأسعار الشقق\nApartments Price Index" → "Apartments Price Index"). */
const english = (c: Cell | undefined): string => {
  const lines = (typeof c === "string" ? c : "").split(/\r?\n/).map((l) => cellText(l).replace(/\*+$/, "").trim()).filter((l) => /[A-Za-z]/.test(l));
  return lines.at(-1) ?? "";
};

/**
 * Parses the workbook into monthly and yearly rows of the nine series. Throws (nothing of the file is written) when a
 * header cannot be found or the table does not reconcile:
 *   • 2023 (the base year) must be 100 in every series;
 *   • each year row must be the mean of its 12 months (exact to 0.01 in the real table);
 *   • in each weight row, the member weights must add up to their group's weight, and in every month each group must sit
 *     within 1 point of the weighted mean of its members;
 *   • no month twice, none after `now`, every value positive.
 */
export function parseCbjRpi(bytes: Buffer, c: WorkbookCtx): StatRecord[] {
  return parseCbjRpiSheets(readXlsx(bytes), c);
}

/** `parseCbjRpi` on sheets already read. */
export function parseCbjRpiSheets(sheets: readonly Sheet[], c: WorkbookCtx): StatRecord[] {
  const sheet = sheets.find((s) => s.rows.slice(0, 10).some((r) => r.some((x) => /Residential Property Price Index/i.test(cellText(x)))));
  if (!sheet) throw new Error('sheet "Residential Property Price Index" not found');
  if (!sheet.rows.slice(0, 10).some((r) => r.some((x) => /2023\s*=\s*100/.test(cellText(x))))) throw new Error("not the 2023=100 index");
  const head = sheet.rows.slice(0, 12);
  const col: Record<string, number> = {};
  for (const s of SERIES) {
    const hits = head.flatMap((r) => r.map((x, i) => (s.header.test(english(x)) ? i : -1)).filter((i) => i >= 0));
    // The title repeats the overall name in a merged cell further along the row; the column is the one over the numbers.
    if (hits.length === 0) throw new Error(`column "${s.header.source}" not found`);
    col[s.key] = s.key === "all" ? Math.min(...hits) : hits[0]!;
  }
  if (new Set(Object.values(col)).size !== SERIES.length) throw new Error("two series share a column");
  const periodCol = head.map((r) => r.findIndex((x) => /Period/i.test(cellText(x)))).find((k) => k >= 0);
  if (periodCol === undefined) throw new Error('column "Period" not found');

  const at = (r: Cell[], key: string): number => {
    const v = r[col[key]!];
    if (typeof v !== "number" || !(v > 0)) throw new Error(`${key}: "${String(v)}" is not a positive number`);
    return v;
  };
  const years = new Map<number, Record<string, number>>();
  const months = new Map<string, Record<string, number>>();
  let weights: Record<string, number> | null = null;
  for (const r of sheet.rows.slice(head.findIndex((x) => x[periodCol] !== undefined && /Period/i.test(cellText(x[periodCol]))) + 1)) {
    const p = r[periodCol];
    if (typeof p === "string" && /Relative\s+Importance/i.test(p)) {
      weights = Object.fromEntries(SERIES.map((s) => [s.key, at(r, s.key)]));
      for (const [g, members] of GROUPS) {
        const total = members.reduce((a, m) => a + weights![m]!, 0);
        if (Math.abs(total - weights[g]!) > 0.002) throw new Error(`does not reconcile: weights of ${members.join(" + ")} add up to ${total.toFixed(4)}, ${g} is ${weights[g]!.toFixed(4)}`);
      }
      continue;
    }
    if (typeof p !== "number") continue; // notes and footnotes
    const values = Object.fromEntries(SERIES.map((s) => [s.key, at(r, s.key)]));
    if (p >= 1990 && p <= 2100) {
      if (years.has(p)) throw new Error(`year ${p} twice`);
      years.set(p, values);
    } else if (p > 30_000 && p < 80_000) {
      const month = excelSerialDate(p).slice(0, 7);
      if (months.has(month)) throw new Error(`month ${month} twice`);
      if (!weights) throw new Error(`month ${month} before any weight row`);
      for (const [g, members] of GROUPS) {
        const w = members.reduce((a, m) => a + weights![m]!, 0);
        const mean = members.reduce((a, m) => a + weights![m]! * values[m]!, 0) / w;
        if (Math.abs(mean - values[g]!) > GROUP_TOLERANCE) throw new Error(`does not reconcile: ${month} ${g} is ${values[g]!.toFixed(2)}, its members' weighted mean ${mean.toFixed(2)}; columns misread?`);
      }
      months.set(month, values);
    } else throw new Error(`period ${p} is neither a year nor a date`);
  }
  if (months.size === 0) throw new Error("no monthly rows");
  const late = [...months.keys()].find((m) => m > c.now.toISOString().slice(0, 7));
  if (late) throw new Error(`a month after today: ${late}`);
  const base = years.get(2023);
  if (!base) throw new Error("base year 2023 not found");
  for (const s of SERIES) if (Math.abs(base[s.key]! - 100) > 0.01) throw new Error(`does not reconcile: ${s.key} 2023 is ${base[s.key]}, not 100 (base year)`);
  for (const [y, values] of years) {
    const ms = Array.from({ length: 12 }, (_, i) => months.get(`${y}-${String(i + 1).padStart(2, "0")}`));
    if (ms.some((m) => !m)) throw new Error(`year ${y} without its 12 months`);
    for (const s of SERIES) {
      const mean = ms.reduce((a, m) => a + m![s.key]!, 0) / 12;
      if (Math.abs(mean - values[s.key]!) > 0.01) throw new Error(`does not reconcile: ${s.key} ${y} is ${values[s.key]!.toFixed(3)}, its months average ${mean.toFixed(3)}; rows misread?`);
    }
  }

  const rows: StatRecord[] = [];
  const push = (s: Series, periodType: "month" | "year", span: { start: string; end: string }, v: number) =>
    rows.push(statRecord({
      source_code: CBJ_RPI_SOURCE, publisher: PUBLISHER, source_url: c.url, source_kind: "official_site",
      metric_code: "residential_price_index", metric_ar: `مؤشر أسعار الأصول العقارية السكنية (البنك المركزي): ${s.ar}`, metric_en: "Residential property price index (CBJ, 2023=100)",
      geography_level: s.level, geography: s.geography, property_type: s.type, period_type: periodType, period_start: span.start, period_end: span.end,
      value: num6(v), unit: "index_2023_100", verification_note: NOTE, published_at: c.publishedAt, collected_at: c.collectedAt,
    }));
  for (const [month, values] of [...months.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    for (const s of SERIES) push(s, "month", monthSpan(+month.slice(0, 4), +month.slice(5, 7)), values[s.key]!);
  }
  for (const [y, values] of [...years.entries()].sort(([a], [b]) => a - b)) {
    for (const s of SERIES) push(s, "year", yearSpan(y), values[s.key]!);
  }
  return rows;
}

export function cbjRpiFetcher(opts: { listUrl: string | undefined }): Fetcher {
  return {
    sourceCode: CBJ_RPI_SOURCE,
    async fetch(ctx): Promise<FetchResult> {
      if (!opts.listUrl) throw new Error("OFFICIAL_CBJ_RPI_URL is not set");
      return fetchCbjWorkbook(ctx, opts.listUrl, RPI_FILE, parseCbjRpi);
    },
  };
}
