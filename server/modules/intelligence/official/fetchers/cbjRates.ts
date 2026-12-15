import type { Fetcher, FetchResult } from "../ingest";
import { cellText, excelSerialDate, readXlsx, type Cell, type Sheet } from "../xlsx";
import { fileNameOf, getOk, httpDate, monthSpan, num6, sha256, statRecord, xlsxLinks, type StatRecord } from "./common";

/**
 * CBJ lending rate (SPEC §40.15): the weighted average interest rate on loans and advances, from the "Interest Rate on the
 * Banking Market" table of the CBJ monthly statistical bulletin (workbook "إحصاءات شركات الإيداع", table 37 on 2026-12-12).
 *
 * The CBJ publishes no housing-loan rate (none in any of the 13 bulletin workbooks, checked 2026-12-12). This is the rate on
 * ALL loans and advances, stored under its own metric code and never called a housing rate (owner's decision, 2026-12-12).
 *
 * Read from the real workbook (fixtures/cbj-deposit-companies.xlsx): the sheet is found by its title, not its number; the
 * column by its header ("Loans and Advances" under "… on Credit Facilities"); rows are years (the year's figure is its
 * December) and months, as Excel date serials that are not always the 1st (46140 = 2026-04-28), so only the month counts;
 * a year heading row has no values.
 */

export const CBJ_RATES_SOURCE = "CBJ_RATES";
/** The bulletin workbook on the list page, by its (Arabic) file name; the "-8" style suffix changes between releases. */
export const DEPOSIT_COMPANIES_FILE = /إحصاءات_شركات_الإيداع/u;

const PUBLISHER = "البنك المركزي الأردني";
const NOTE = "رقم رسمي من النشرة الإحصائية الشهرية للبنك المركزي (جلب آلي، بانتظار الاعتماد). سعر جميع القروض والسلف، وليس سعر القروض السكنية";

export interface WorkbookCtx { url: string; publishedAt: string; collectedAt: string; now: Date }

const isRateSheet = (s: Sheet) => s.rows.slice(0, 8).some((r) => r.some((c) => /Interest\s+Rate\s+on\s+the\s+Banking\s+Market/i.test(cellText(c))));

/**
 * The monthly rows of the loans-and-advances rate. Throws (nothing of the file is written) when the sheet, the column or
 * the rows cannot be told, or when it does not reconcile:
 *   • each year row equals that year's December row (true for every year in the real table);
 *   • every rate is between 0 and 30 %; no month twice; no month after `now`.
 */
export function parseCbjRates(bytes: Buffer, c: WorkbookCtx): StatRecord[] {
  return parseCbjRatesSheets(readXlsx(bytes), c);
}

/** `parseCbjRates` on sheets already read. */
export function parseCbjRatesSheets(all: readonly Sheet[], c: WorkbookCtx): StatRecord[] {
  const sheets = all.filter(isRateSheet);
  if (sheets.length !== 1) throw new Error(`"Interest Rate on the Banking Market" sheet: found ${sheets.length}, expected 1`);
  const rows = sheets[0]!.rows;
  const groupAt = rows.findIndex((r) => r.some((x) => /Weighted\s+Average\s+Interest\s+Rate\s+on\s+Credit\s+Facilities/i.test(cellText(x))));
  if (groupAt < 0) throw new Error('header "Weighted Average Interest Rate on Credit Facilities" not found');
  const groupCol = rows[groupAt]!.findIndex((x) => /Credit\s+Facilities/i.test(cellText(x)));
  let headAt = -1;
  let col = -1;
  for (let i = groupAt; i < Math.min(rows.length, groupAt + 4) && col < 0; i++) {
    col = rows[i]!.findIndex((x) => /Loans\s+and\s+Advances/i.test(cellText(x)));
    headAt = i;
  }
  if (col < 0) throw new Error('column "Loans and Advances" not found');
  if (col < groupCol) throw new Error('"Loans and Advances" is not under "Credit Facilities"');
  const periodCol = rows.slice(groupAt, groupAt + 6).map((r) => r.findIndex((x) => /Period/i.test(cellText(x)))).find((k) => k >= 0);
  if (periodCol === undefined) throw new Error('column "Period" not found');

  const years = new Map<number, number>();
  const months = new Map<string, number>();
  for (const r of rows.slice(headAt + 1)) {
    const p: Cell = r[periodCol] ?? null;
    const v: Cell = r[col] ?? null;
    if (typeof p !== "number") continue; // notes, footnotes
    if (v === null || v === "") continue; // a year heading
    if (typeof v !== "number") throw new Error(`rate "${String(v)}" is not a number (period ${p})`);
    if (!(v > 0 && v < 30)) throw new Error(`rate ${v} out of range (period ${p})`);
    if (p >= 1990 && p <= 2100) {
      if (years.has(p)) throw new Error(`year ${p} twice`);
      years.set(p, v);
    } else if (p > 30_000 && p < 80_000) {
      const month = excelSerialDate(p).slice(0, 7);
      if (months.has(month)) throw new Error(`month ${month} twice`);
      months.set(month, v);
    } else throw new Error(`period ${p} is neither a year nor a date`);
  }
  if (months.size === 0) throw new Error("no monthly rows");
  const nowMonth = c.now.toISOString().slice(0, 7);
  const late = [...months.keys()].find((m) => m > nowMonth);
  if (late) throw new Error(`a month after today: ${late}`);
  let checked = 0;
  for (const [y, v] of years) {
    const dec = months.get(`${y}-12`);
    if (dec === undefined) continue;
    if (Math.abs(dec - v) > 0.005) throw new Error(`does not reconcile: ${y} is ${v}, its December ${dec}; rows misread?`);
    checked++;
  }
  if (checked === 0) throw new Error("does not reconcile: no year with its December to compare");

  return [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, v]) => {
    const span = monthSpan(+month.slice(0, 4), +month.slice(5, 7));
    return statRecord({
      source_code: CBJ_RATES_SOURCE, publisher: PUBLISHER, source_url: c.url, source_kind: "official_site",
      metric_code: "loans_advances_rate", metric_ar: "الوسط المرجح لسعر الفائدة على القروض والسلف (جميع القروض، ليس السكنية)", metric_en: "Weighted average rate on loans and advances (all loans, not housing)",
      geography_level: "country", geography: "Jordan", property_type: "all", period_type: "month", period_start: span.start, period_end: span.end,
      value: num6(v), unit: "percent", verification_note: NOTE, published_at: c.publishedAt, collected_at: c.collectedAt,
    });
  });
}

/** One CBJ bulletin workbook: found on the list page by its file name, downloaded, skipped when its hash is stored. */
export async function fetchCbjWorkbook(
  ctx: Parameters<Fetcher["fetch"]>[0],
  listUrl: string,
  fileName: RegExp,
  parse: (bytes: Buffer, c: WorkbookCtx) => StatRecord[],
): Promise<FetchResult> {
  const page = await getOk(ctx.http, listUrl);
  const links = xlsxLinks(page.text(), listUrl).filter((u) => fileName.test(fileNameOf(u)));
  if (links.length === 0) throw new Error(`no workbook matching ${fileName} on the list page`);
  if (links.length > 1) throw new Error(`${links.length} workbooks match ${fileName} on the list page`);
  const url = links[0]!;
  let bytes: Buffer = Buffer.alloc(0);
  try {
    const res = await getOk(ctx.http, url);
    bytes = res.bytes;
    if (ctx.knownHashes.has(sha256(bytes))) return { files: [] };
    const records = parse(bytes, { url, publishedAt: httpDate(res.header?.("last-modified")), collectedAt: ctx.now.toISOString().slice(0, 10), now: ctx.now });
    return { files: [{ url, bytes, extension: "xlsx", records }] };
  } catch (error) {
    return { files: [{ url, bytes, extension: "xlsx", error: (error as Error).message.slice(0, 200) }] };
  }
}

export function cbjRatesFetcher(opts: { listUrl: string | undefined }): Fetcher {
  return {
    sourceCode: CBJ_RATES_SOURCE,
    async fetch(ctx): Promise<FetchResult> {
      if (!opts.listUrl) throw new Error("OFFICIAL_CBJ_BULLETIN_URL is not set");
      return fetchCbjWorkbook(ctx, opts.listUrl, DEPOSIT_COMPANIES_FILE, parseCbjRates);
    },
  };
}
