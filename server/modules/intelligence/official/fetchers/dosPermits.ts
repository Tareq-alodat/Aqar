import type { Fetcher, FetchResult } from "../ingest";
import { quarterSpan, sha256, statRecord, type StatRecord } from "./common";
import { expectCategories, parseJsonStat, queryPxweb, type JsonStatTable } from "./pxweb";

/**
 * DoS building licences (SPEC §40.15): folder `19` of the DoS PxWeb API, tables `BUILD_T1` (licences by issuing authority,
 * licence type and building kind) and `BUILD_T3` (licences for new buildings by governorate and wall material).
 *
 * Read from the real answers (fixtures/dos-permits-build-t1.jsonstat.json, …-t3…, 2026-12-12):
 *   • quarterly (dimension ROUND), not monthly; 2024 is absent from the table;
 *   • a quarter not published yet is 0 in every cell (2026 Q4 on 2026-12-12), not empty, so it is dropped, never stored as 0;
 *   • BUILD_T2's labels do not match its numbers (its "Licenses" exceed BUILD_T1's totals, its dwellings equal its areas),
 *     so it is not used.
 *
 * Both tables are one file: the check that ties them (below) needs both, and either one alone is not written.
 */

export const DOS_PERMITS_SOURCE = "DOS_PERMITS";
export const DOS_PERMITS_TABLES = { t1: "19/BUILD_T1", t3: "19/BUILD_T3" } as const;
const FIRST_YEAR = 2018;

const PUBLISHER = "دائرة الإحصاءات العامة";
const NOTE = "رقم رسمي من قاعدة بيانات دائرة الإحصاءات (جلب آلي، بانتظار الاعتماد)";

/** The 12 governorates of BUILD_T3 by code, with the names used elsewhere in the statistics. */
const GOVERNORATES: Record<string, { en: string; re: RegExp }> = {
  "11": { en: "Amman", re: /^Amman$/ }, "12": { en: "Balqa", re: /^Balqa$/ }, "13": { en: "Zarqa", re: /^Zarqa$/ }, "14": { en: "Madaba", re: /^Madaba$/ },
  "21": { en: "Irbid", re: /^Irbid$/ }, "22": { en: "Mafraq", re: /^Mafraq$/ }, "23": { en: "Jerash", re: /^Jarash$/ }, "24": { en: "Ajloun", re: /^Ajloun$/ },
  "31": { en: "Karak", re: /^Karak$/ }, "32": { en: "Tafilah", re: /^Tafiela$/ }, "33": { en: "Ma'an", re: /^Ma'an$/ }, "34": { en: "Aqaba", re: /^Aqaba$/ },
};
const QUARTERS = { "1": /^First$/, "2": /^Second$/, "3": /^Third$/, "4": /^Fourth$/ };

/** Every query names every dimension: an empty query makes the server drop the quarter and governorate (seen on the real API). */
export const T1_QUERY = [
  { code: "KIND_SIDE", values: ["1", "2", "3", "5"] },
  { code: "KIND_BUILD", values: ["1", "2", "3", "5", "6"] },
  { code: "KIND_LICS", values: ["1", "2", "3"] },
  { code: "ROUND", values: ["1", "2", "3", "4"] },
];
export const T3_QUERY = [
  { code: "KIND_BUILD", values: ["1", "2", "3"] },
  { code: "MAT_BUILD", values: ["1", "2"] },
  { code: "GOV", values: Object.keys(GOVERNORATES) },
  { code: "ROUND", values: ["1", "2", "3", "4"] },
];

const sum = (xs: Array<number | null | undefined>): number => xs.reduce<number>((a, x) => a + (typeof x === "number" ? x : 0), 0);
const allOf = (t: JsonStatTable, dim: string) => t.dims[dim]!.codes;

function checkTables(t1: JsonStatTable, t3: JsonStatTable): void {
  expectCategories(t1, "KIND_SIDE", { "1": /Greater Amman/i, "2": /^Municipalities$/i, "3": /Joint district/i, "5": /Regional/i });
  expectCategories(t1, "KIND_BUILD", { "1": /^Residential \(Number\)$/i, "2": /^Nonresidential \(Number\)$/i, "5": /^Total area \(000 M2\)$/i });
  expectCategories(t1, "KIND_LICS", { "1": /^New buildings$/i, "2": /^Extension/i, "3": /^Existing buildings$/i });
  expectCategories(t1, "ROUND", QUARTERS);
  expectCategories(t3, "KIND_BUILD", { "1": /^No\. of Licenses$/i });
  expectCategories(t3, "ROUND", QUARTERS);
  expectCategories(t3, "GOV", Object.fromEntries(Object.entries(GOVERNORATES).map(([k, g]) => [k, g.re])));
  if (allOf(t3, "GOV").length !== 12) throw new Error(`BUILD_T3: ${allOf(t3, "GOV").length} governorates, expected 12`);
  for (const t of [t1, t3]) if (!t.dims.TIME) throw new Error("dimension TIME not found");
}

/**
 * Parses BUILD_T1 + BUILD_T3 into quarterly rows, for every published quarter from 2018 that has ended by `now`:
 *   • country: residential and non-residential licences (all licence types) and the licensed area (thousand m²), from T1;
 *   • new-building licences (residential + non-residential) for the country (T1) and each governorate (T3).
 * Reconciles, or throws so that nothing is written: in every quarter taken, T1's new residential + new non-residential
 * licences must equal T3's licences summed over the governorates and wall materials (exact; true for every quarter of
 * the real tables). A quarter that is 0 in both tables is "not published yet" and left out; one that is 0 in only one
 * of them does not reconcile.
 */
export function parseDosPermits(t1Text: string, t3Text: string, c: { t1Url: string; t3Url: string; collectedAt: string; now: Date }): StatRecord[] {
  const t1 = parseJsonStat(t1Text);
  const t3 = parseJsonStat(t3Text);
  checkTables(t1, t3);
  const sides = allOf(t1, "KIND_SIDE");
  const lics = allOf(t1, "KIND_LICS");
  const mats = allOf(t3, "MAT_BUILD");
  const govs = allOf(t3, "GOV");
  const t1v = (kind: string, lic: string[], q: string, y: string) => sum(sides.flatMap((s) => lic.map((l) => t1.at({ KIND_SIDE: s, KIND_BUILD: kind, KIND_LICS: l, ROUND: q, TIME: y }))));
  const t3v = (gov: string[], q: string, y: string) => sum(gov.flatMap((g) => mats.map((m) => t3.at({ KIND_BUILD: "1", MAT_BUILD: m, GOV: g, ROUND: q, TIME: y }))));

  const years = allOf(t1, "TIME").filter((y) => /^\d{4}$/.test(y) && +y >= FIRST_YEAR);
  const missing = years.find((y) => !allOf(t3, "TIME").includes(y));
  if (missing) throw new Error(`BUILD_T3 has no ${missing}, BUILD_T1 has`);
  const today = c.now.toISOString().slice(0, 10);
  const common = { source_code: DOS_PERMITS_SOURCE, publisher: PUBLISHER, source_kind: "official_api", period_type: "quarter", verification_note: NOTE, collected_at: c.collectedAt } as const;
  const rows: StatRecord[] = [];
  let quarters = 0;
  for (const y of years) {
    for (const q of ["1", "2", "3", "4"]) {
      const span = quarterSpan(+y, +q);
      const newT1 = t1v("1", ["1"], q, y) + t1v("2", ["1"], q, y);
      const newT3 = t3v(govs, q, y);
      const anyT1 = sum(["1", "2", "3", "5", "6"].map((k) => t1v(k, lics, q, y)));
      if (anyT1 === 0 && newT3 === 0) continue; // not published yet
      if (span.end >= today) throw new Error(`${y} Q${q} has figures but has not ended`);
      if (newT1 !== newT3) throw new Error(`does not reconcile: ${y} Q${q} new-building licences: BUILD_T1 ${newT1} ≠ BUILD_T3 ${newT3}; columns misread?`);
      quarters++;
      const p = { ...common, period_start: span.start, period_end: span.end };
      const t1Row = { ...p, source_url: c.t1Url, geography_level: "country", geography: "Jordan" };
      rows.push(statRecord({ ...t1Row, metric_code: "building_permits", metric_ar: "رخص البناء (كل الأنواع)", metric_en: "Building permits (all licence types)", property_type: "residential", value: String(t1v("1", lics, q, y)), unit: "count" }));
      rows.push(statRecord({ ...t1Row, metric_code: "building_permits", metric_ar: "رخص البناء (كل الأنواع)", metric_en: "Building permits (all licence types)", property_type: "nonresidential", value: String(t1v("2", lics, q, y)), unit: "count" }));
      rows.push(statRecord({ ...t1Row, metric_code: "licensed_area", metric_ar: "المساحة المرخصة", metric_en: "Licensed area", property_type: "all", value: String(t1v("5", lics, q, y)), unit: "thousand_m2" }));
      rows.push(statRecord({ ...t1Row, metric_code: "new_building_permits", metric_ar: "رخص الأبنية الجديدة", metric_en: "Permits for new buildings", property_type: "all", value: String(newT1), unit: "count" }));
      for (const g of govs) {
        rows.push(statRecord({ ...p, source_url: c.t3Url, geography_level: "governorate", geography: GOVERNORATES[g]!.en, metric_code: "new_building_permits", metric_ar: "رخص الأبنية الجديدة", metric_en: "Permits for new buildings", property_type: "all", value: String(t3v([g], q, y)), unit: "count" }));
      }
    }
  }
  if (quarters === 0) throw new Error(`no published quarter from ${FIRST_YEAR}`);
  return rows;
}

/** Queries both tables every run; one file holds both answers, and an answer pair already stored brings nothing new. */
export function dosPermitsFetcher(opts: { apiBase: string | undefined }): Fetcher {
  return {
    sourceCode: DOS_PERMITS_SOURCE,
    async fetch({ http, now, knownHashes }): Promise<FetchResult> {
      if (!opts.apiBase) throw new Error("OFFICIAL_DOS_PXWEB_URL is not set");
      const base = opts.apiBase.replace(/\/+$/, "");
      const t1Url = `${base}/${DOS_PERMITS_TABLES.t1}`;
      const t3Url = `${base}/${DOS_PERMITS_TABLES.t3}`;
      const r1 = await queryPxweb(http, t1Url, T1_QUERY);
      const r3 = await queryPxweb(http, t3Url, T3_QUERY);
      // the stored file: both stable answers, as one JSON document.
      const bytes = Buffer.from(JSON.stringify({ [DOS_PERMITS_TABLES.t1]: JSON.parse(r1.bytes.toString("utf8")), [DOS_PERMITS_TABLES.t3]: JSON.parse(r3.bytes.toString("utf8")) }), "utf8");
      if (knownHashes.has(sha256(bytes))) return { files: [] };
      try {
        const records = parseDosPermits(r1.text, r3.text, { t1Url, t3Url, collectedAt: now.toISOString().slice(0, 10), now });
        return { files: [{ url: t1Url, bytes, extension: "json", records }] };
      } catch (error) {
        return { files: [{ url: t1Url, bytes, extension: "json", error: (error as Error).message.slice(0, 200) }] };
      }
    },
  };
}
