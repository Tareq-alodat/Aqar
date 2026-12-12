import type { Fetcher, FetchResult } from "../ingest";
import { monthSpan, num6, statRecord, type StatRecord } from "./common";
import { expectCategories, parseJsonStat, queryPxweb } from "./pxweb";

/**
 * DoS consumer price index, the rents item (SPEC §40.15): table `15/CPI_T1` of the DoS PxWeb API, "Monthly Consumer Price
 * Index (2018=100)", item `041 Rents`.
 *
 * Read from the real answer (fixtures/dos-cpi-rent.jsonstat.json, 2026-12-12): monthly from 2006M01, but the early years are
 * on older bases (all items jumps from 97.59 to 78.90 at 2010M01) and the rents item is empty for 2010–2015 and 2017. So
 * only months from 2018 (the base year: every 2018 month is 100) are taken, and the base is checked, not assumed.
 *
 * Rows: the rents index for every month (reported), and its change on the same month a year earlier (derived, with the
 * formula in the derivation note), from 2019.
 */

export const DOS_CPI_SOURCE = "DOS_CPI_RENT";
export const DOS_CPI_TABLE = "15/CPI_T1";
const FIRST_YEAR = 2018;
const RENTS = "041";

const PUBLISHER = "دائرة الإحصاءات العامة";
const NOTE = "رقم رسمي من قاعدة بيانات دائرة الإحصاءات (جلب آلي، بانتظار الاعتماد)";

const monthKey = (code: string): { y: number; m: number } | null => {
  const m = /^(\d{4})M(\d{2})$/.exec(code);
  return m && +m[2]! >= 1 && +m[2]! <= 12 ? { y: +m[1]!, m: +m[2]! } : null;
};

/**
 * Parses the JSON-stat answer of the rents query into statistics rows. Throws (nothing of the file is written) when the
 * table is not the one expected or does not reconcile:
 *   • the item `041` must be "Rents", the time codes `YYYYMmm`, every month from 2018 present, in order, with a value;
 *   • 2018 must average 100 (the table's base year; another base means another table);
 *   • no month may move more than 25 % from the one before (a misread column or a base change);
 *   • no month after `now`.
 */
export function parseDosCpiRent(text: string, c: { url: string; collectedAt: string; now: Date }): StatRecord[] {
  const t = parseJsonStat(text);
  expectCategories(t, "ITEM_CPI", { [RENTS]: /Rents/i });
  if (!/2018\s*=\s*100/.test(t.label)) throw new Error(`not the 2018=100 index: "${t.label}"`);
  const times = t.dims.TIME?.codes;
  if (!times?.length) throw new Error("dimension TIME not found");
  const months = times.map((code) => ({ code, k: monthKey(code) }));
  const bad = months.find((x) => !x.k);
  if (bad) throw new Error(`time code ${bad.code} is not YYYYMmm`);
  const taken = months.filter((x) => x.k!.y >= FIRST_YEAR).map((x) => ({ ...x.k!, code: x.code, v: t.at({ ITEM_CPI: RENTS, TIME: x.code }) }));
  if (taken.length < 12) throw new Error(`fewer than 12 months from ${FIRST_YEAR}`);
  taken.forEach((x, i) => {
    const expected = i === 0 ? { y: FIRST_YEAR, m: 1 } : taken[i - 1]!.m === 12 ? { y: taken[i - 1]!.y + 1, m: 1 } : { y: taken[i - 1]!.y, m: taken[i - 1]!.m + 1 };
    if (x.y !== expected.y || x.m !== expected.m) throw new Error(`months not consecutive: ${x.code} after ${i ? taken[i - 1]!.code : "the start"}`);
    if (typeof x.v !== "number" || !(x.v > 0)) throw new Error(`rents ${x.code}: no value`);
    if (i > 0 && Math.abs(x.v / (taken[i - 1]!.v as number) - 1) > 0.25) throw new Error(`does not reconcile: rents moved more than 25 % at ${x.code}; base change or misread?`);
  });
  const nowKey = c.now.getUTCFullYear() * 12 + c.now.getUTCMonth() + 1;
  const last = taken.at(-1)!;
  if (last.y * 12 + last.m > nowKey) throw new Error(`a month after today: ${last.code}`);
  const base = taken.filter((x) => x.y === FIRST_YEAR).reduce((a, x) => a + (x.v as number), 0) / 12;
  if (Math.abs(base - 100) > 0.05) throw new Error(`does not reconcile: ${FIRST_YEAR} averages ${base.toFixed(2)}, not 100 (base year)`);

  const common = { source_code: DOS_CPI_SOURCE, publisher: PUBLISHER, source_url: c.url, source_kind: "official_api", geography_level: "country", geography: "Jordan", property_type: "residential_rent", verification_note: NOTE, collected_at: c.collectedAt } as const;
  const rows: StatRecord[] = [];
  const byKey = new Map(taken.map((x) => [x.y * 12 + x.m, x.v as number]));
  for (const x of taken) {
    const span = monthSpan(x.y, x.m);
    rows.push(statRecord({ ...common, metric_code: "cpi_rent_index", metric_ar: "الرقم القياسي لأسعار المستهلك: بند الإيجارات", metric_en: "Consumer price index: rents (2018=100)", period_type: "month", period_start: span.start, period_end: span.end, value: num6(x.v as number), unit: "index_2018_100" }));
    const prior = byKey.get(x.y * 12 + x.m - 12);
    if (prior !== undefined) {
      rows.push(statRecord({
        ...common, metric_code: "rent_inflation_yoy", metric_ar: "التغير السنوي في الإيجارات (الرقم القياسي لأسعار المستهلك)", metric_en: "Rent inflation YoY",
        period_type: "month", period_start: span.start, period_end: span.end, value: num6(Math.round((x.v as number / prior - 1) * 1e4) / 100), unit: "percent",
        derivation: "derived", derivation_note: `(CPI_T1 041 Rents ${x.code} / ${x.y - 1}M${String(x.m).padStart(2, "0")} − 1) × 100, rounded to 2 decimals`,
      }));
    }
  }
  return rows;
}

/** Queries the rents item every run; a run whose answer has the hash of a stored file brings nothing new. */
export function dosCpiRentFetcher(opts: { apiBase: string | undefined }): Fetcher {
  return {
    sourceCode: DOS_CPI_SOURCE,
    async fetch({ http, now, knownHashes }): Promise<FetchResult> {
      if (!opts.apiBase) throw new Error("OFFICIAL_DOS_PXWEB_URL is not set");
      const url = `${opts.apiBase.replace(/\/+$/, "")}/${DOS_CPI_TABLE}`;
      // the same items as the real sample: all items, housing, rents (only rents is taken).
      const res = await queryPxweb(http, url, [{ code: "ITEM_CPI", values: ["0", "04", RENTS] }]);
      if (knownHashes.has(res.hash)) return { files: [] };
      try {
        const records = parseDosCpiRent(res.text, { url, collectedAt: now.toISOString().slice(0, 10), now });
        return { files: [{ url, bytes: res.bytes, extension: "json", records }] };
      } catch (error) {
        return { files: [{ url, bytes: res.bytes, extension: "json", error: (error as Error).message.slice(0, 200) }] };
      }
    },
  };
}
