import { execFile } from "node:child_process";
import type { Fetcher, FetchResult, HttpClient } from "../ingest";
import { STATS_COLUMNS } from "../schema";


/**
 * DLS monthly market report (SPEC §40.15 (a)): `portal.jordan.gov.jo/OD/files/<id>.pdf`.
 *
 * The layout read by `parseDlsText` is the one of the real reports, checked on the August 2024 report
 * (`fixtures/6920.pdf`, `dlsMonthly.real.test.ts`). Any other layout throws, and nothing of that file is written.
 */

export const DLS_SOURCE = "DLS_MONTHLY";
export const DLS_FILE_URL = /\/OD\/files\/(\d+)\.pdf/g;

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
/** Western digits, no thousands separators. */
export const toWesternDigits = (s: string): string => s.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d))).replace(/[٬،]/g, ",");

/** Month names (Arabic Levantine, Arabic Egyptian / Gulf, English), each with its month number. */
const MONTH_NAMES: Array<[string, number]> = [
  ["كانون الثاني", 1], ["يناير", 1], ["January", 1],
  ["شباط", 2], ["فبراير", 2], ["February", 2],
  ["آذار", 3], ["اذار", 3], ["مارس", 3], ["March", 3],
  ["نيسان", 4], ["أبريل", 4], ["ابريل", 4], ["April", 4],
  ["أيار", 5], ["ايار", 5], ["مايو", 5], ["May", 5],
  ["حزيران", 6], ["يونيو", 6], ["June", 6],
  ["تموز", 7], ["يوليو", 7], ["July", 7],
  ["آب", 8], ["اب", 8], ["أغسطس", 8], ["اغسطس", 8], ["August", 8],
  ["أيلول", 9], ["ايلول", 9], ["سبتمبر", 9], ["September", 9],
  ["تشرين الأول", 10], ["تشرين الاول", 10], ["أكتوبر", 10], ["اكتوبر", 10], ["October", 10],
  ["تشرين الثاني", 11], ["نوفمبر", 11], ["November", 11],
  ["كانون الأول", 12], ["كانون الاول", 12], ["ديسمبر", 12], ["December", 12],
];
const escape = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s*");
// Longest names first, so "كانون الثاني" wins over a shorter overlap. A name must stand alone: no letter right before or after
// it (so "اب" without the madda matches the word "اب", never the end of "الكتاب"). English names are capitalised: the
// verb "may" is not a month.
const NAMES_BY_LENGTH = [...MONTH_NAMES].sort((a, b) => b[0].length - a[0].length);
const MONTH_RE = new RegExp(`(?<!\\p{L})(${NAMES_BY_LENGTH.map(([n]) => escape(n)).join("|")})(?!\\p{L})`, "gu");
const monthOf = (name: string): number => {
  const flat = name.replace(/\s+/g, " ");
  return MONTH_NAMES.find(([n]) => n === flat)![1];
};

/**
 * The report month from its text ("لشهر آب 2024", "لشهر آب من عام 2024" / "August 2024"). The FIRST month name followed by a year (optionally as
 * "آب/أغسطس 2024") wins, so a later range such as "(كانون الثاني - آب)" cannot win; without any "month year" pair, the
 * first month name mentioned and the first year in the text. Only the first 1,500 characters (the title) are read.
 * null when it cannot be told.
 */
export function detectPeriod(text: string): { year: number; month: number } | null {
  const head = toWesternDigits(text).slice(0, 1500);
  const matches = [...head.matchAll(MONTH_RE)];
  for (const m of matches) {
    const after = head.slice(m.index! + m[0].length, m.index! + m[0].length + 40);
    const alt = new RegExp(`^\\s*[/\\-–]\\s*(?:${NAMES_BY_LENGTH.map(([n]) => escape(n)).join("|")})`, "u").exec(after);
    const rest = alt ? after.slice(alt[0].length) : after;
    const y = /^\s*[,،]?\s*(?:(?:من\s+)?ل?عام\s+|of\s+)?(20\d{2})(?!\d)/u.exec(rest);
    if (y) return { year: +y[1]!, month: monthOf(m[1]!) };
  }
  const first = matches[0];
  const year = /(?<!\d)(20\d{2})(?!\d)/.exec(head)?.[1];
  return first && year ? { year: +year, month: monthOf(first[1]!) } : null;
}

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const pad = (n: number) => String(n).padStart(2, "0");

interface Ctx { url: string; publishedAt: string; collectedAt: string }

const base = (c: Ctx, period: { year: number; month: number }) => ({
  country_code: "JO", source_code: DLS_SOURCE, publisher: "دائرة الأراضي والمساحة", source_url: c.url, source_kind: "official_pdf",
  unit: "count", change_pct: "", change_vs: "", derivation: "reported", derivation_note: "", verification_tier: "T3",
  verification_note: "رقم رسمي من التقرير الشهري للدائرة (جلب آلي، بانتظار الاعتماد)", published_at: c.publishedAt, collected_at: c.collectedAt,
  _ytd: `${period.year}-01-01`, _end: `${period.year}-${pad(period.month)}-${pad(lastDay(period.year, period.month))}`, _start: `${period.year}-${pad(period.month)}-01`,
});

/** Bidirectional control marks that `pdftotext` puts around right-to-left runs. */
const BIDI_MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * The lines of table `n` ("جدول رقم (3)" / "Table No. (3)"): from its heading to the next table heading. Both headings are
 * looked for, since the Arabic one comes out of `pdftotext` in different orders ("جدول رقم ( :)3", ":)5( جدول رقم").
 */
function tableLines(lines: readonly string[], n: number): string[] {
  const heading = (k: number | string) =>
    new RegExp(`Table\\s+No\\.?\\s*\\(\\s*${k}\\s*\\)|جدول\\s*رقم\\s*\\(\\s*:?\\s*\\)?\\s*${k}(?!\\d)|\\)\\s*${k}\\s*\\(\\s*جدول`, "u");
  const any = heading("\\d+");
  const first = lines.findIndex((l) => heading(n).test(l));
  if (first < 0) throw new Error(`table ${n} not found`);
  // the Arabic and the English heading are on neighbouring lines: skip every heading of the same table.
  let i = first + 1;
  while (i < lines.length && (heading(n).test(lines[i]!) || !any.test(lines[i]!))) i++;
  return lines.slice(first, i);
}

/** A table row: only numbers (signed, with thousands separators), optionally followed by its label (no digits). */
const tableRow = (line: string, count: number): number[] | null => {
  const m = new RegExp(`^\\s*((?:-?\\d[\\d,]*\\s+){${count - 1}}-?\\d[\\d,]*)(?:\\s+[^\\d]*)?$`).exec(line);
  return m ? m[1]!.trim().split(/\s+/).map((x) => Number(x.replace(/,/g, ""))) : null;
};
const hasLabel = (lines: readonly string[], ...res: RegExp[]) => lines.some((l) => res.some((re) => re.test(l)));

/**
 * One governorate table (3: year to date, 4: the month). The real layout, left to right after `pdftotext -layout`:
 *
 *   % change lands | % change apartments | <year A> lands | <year A> apartments | <year B> lands | <year B> apartments | label
 *
 * with the rows Amman ("محافظة العاصمة" / "Amman Gov."), the other governorates ("باقي محافظات المملكة" / "All Other Gov.")
 * and their sub total, in that order. A label may sit on the line before or after its numbers, so the rows are taken by
 * position and checked: Amman + others = sub total in all four count columns. Which year is which and whether lands come
 * before apartments are read from the table's own headers ("2024 … 2023", "Lands … Apartments"), not assumed.
 */
function governorateTable(lines: readonly string[], n: number, year: number) {
  const t = tableLines(lines, n);
  if (!hasLabel(t, /محافظة\s*العاصمة/u, /Amman\s+Gov/i)) throw new Error(`governorate row not found in table ${n}: Amman`);
  if (!hasLabel(t, /باقي\s*محافظات/u, /All\s+Other\s+Gov/i)) throw new Error(`governorate row not found in table ${n}: other governorates`);
  const parsed = t.map((l) => tableRow(l, 6));
  const rows = parsed.filter((r): r is number[] => r !== null);
  if (rows.length < 3) throw new Error(`governorate row not found or incomplete in table ${n}: ${rows.length} of 3 rows`);
  const [amman, others, total] = rows as [number[], number[], number[]];
  for (let k = 2; k < 6; k++) {
    if (amman[k]! + others[k]! !== total[k]) throw new Error(`does not reconcile: table ${n} Amman + other governorates ≠ sub total (column ${k + 1}); rows misread?`);
  }
  // The column headers above the first row that name both years, left to right ("2024   2023", "آب2024/   آب2023/"); not
  // the title's "2024-2023", and not the chart under the table (its axis runs the other way). They must all agree.
  const header = t.slice(1, parsed.findIndex((r) => r !== null));
  const orders = header
    .map((l) => [...l.matchAll(/(?<![\d-])(20\d{2})(?![\d-])/g)].map((m) => +m[1]!))
    .filter((ys) => ys.length === 2 && ys[0] !== ys[1]);
  const years = orders[0];
  if (!years || !years.includes(year)) throw new Error(`table ${n}: year header with ${year} not found`);
  if (orders.some((o) => o[0] !== years[0])) throw new Error(`table ${n}: the year headers disagree on the column order`);
  const at = years[0] === year ? 2 : 4;
  // "Lands  Apartments  Lands  Apartments  Lands  Apartments": every pair in the same order.
  const types = header.map((l) => l.match(/\b(?:Lands|Apartments)\b/g) ?? []).find((m) => m.length >= 2);
  if (!types) throw new Error(`table ${n}: "Lands / Apartments" header not found`);
  if (types.some((x, i) => x === types[i % 2 === 0 ? 1 : 0] || (i % 2 === 0 && x !== types[0]))) throw new Error(`table ${n}: the "Lands / Apartments" header is not in one order`);
  const [land, apt] = types[0] === "Lands" ? [at, at + 1] : [at + 1, at];
  return { amman: { apartment: amman[apt]!, land: amman[land]! }, others: { apartment: others[apt]!, land: others[land]! } };
}

/**
 * Table 5, apartments sold by size, year to date: the row that ends with the report year holds the three bands, in the
 * order of the header ("More than 150 m | Between (120-150) m2 | Less than 120m | Year", read from the header itself).
 */
function sizeTable(lines: readonly string[], year: number) {
  const t = tableLines(lines, 5);
  const row = t.map((l) => /^\s*([\d,]+)\s+([\d,]+)\s+([\d,]+)\s+(20\d{2})\s*$/.exec(l)).find((m) => m && +m[4]! === year);
  if (!row) throw new Error(`apartment size row not found: table 5, ${year}`);
  const header = t.find((l) => /More\s+than\s+150/i.test(l) && /Less\s+than\s+120/i.test(l) && /Between/i.test(l))
    ?? t.find((l) => /أكبر\s*من/u.test(l) && /أقل\s*من/u.test(l) && /بين/u.test(l));
  if (!header) throw new Error("apartment size row not found: table 5 header");
  const pos = (re: RegExp) => header.search(re);
  const named = [
    { type: "apartment_gt150m2", at: pos(/More\s+than|أكبر\s*من/iu) },
    { type: "apartment_120_150m2", at: pos(/Between|بين/iu) },
    { type: "apartment_lt120m2", at: pos(/Less\s+than|أقل\s*من/iu) },
  ].sort((a, b) => a.at - b.at);
  return named.map((b, i) => ({ type: b.type, value: Number(row[i + 1]!.replace(/,/g, "")) }));
}

/**
 * Parses the text of the report (`pdftotext -layout`): tables 3 (sales by governorate, year to date), 4 (the same, the
 * report month) and 5 (apartments by size, year to date). Anything that does not match throws: the caller writes nothing.
 */
export function parseDlsText(text: string, c: Ctx): Record<string, string>[] {
  const clean = toWesternDigits(text.replace(BIDI_MARKS, ""));
  const period = detectPeriod(clean);
  if (!period) throw new Error("cannot tell the report month");
  const b = base(c, period);
  const lines = clean.split(/\r?\n/);
  const rows: Record<string, string>[] = [];
  const push = (v: { metric: string; ar: string; en: string; level: string; geography: string; type: string; ptype: "month" | "ytd"; value: number }) =>
    rows.push({
      country_code: b.country_code, source_code: b.source_code, publisher: b.publisher, source_url: b.source_url, source_kind: b.source_kind,
      metric_code: v.metric, metric_ar: v.ar, metric_en: v.en, geography_level: v.level, geography: v.geography, property_type: v.type,
      period_type: v.ptype, period_start: v.ptype === "ytd" ? b._ytd : b._start, period_end: b._end, value: String(v.value), unit: b.unit,
      change_pct: "", change_vs: "", derivation: "reported", derivation_note: "", verification_tier: "T3", verification_note: b.verification_note,
      published_at: b.published_at, collected_at: b.collected_at,
    });

  const ytd = governorateTable(lines, 3, period.year);
  const month = governorateTable(lines, 4, period.year);
  for (const [level, geography, key] of [["governorate", "Amman", "amman"], ["governorate_group", "Other governorates", "others"]] as const) {
    for (const [ptype, table] of [["month", month], ["ytd", ytd]] as const) {
      for (const type of ["apartment", "land"] as const) {
        push({ metric: "sales_count", ar: "عدد البيوع", en: "Number of sales", level, geography, type, ptype, value: table[key][type] });
      }
    }
  }
  for (const band of sizeTable(lines, period.year)) {
    push({ metric: "sales_count", ar: "عدد بيوع الشقق حسب المساحة", en: "Apartment sales by size", level: "country", geography: "Jordan", type: band.type, ptype: "ytd", value: band.value });
  }
  checkReconciles(rows);
  return rows;
}

/**
 * Cross-checks that catch a misread table (e.g. columns swapped in the right-to-left `pdftotext` output), which would
 * otherwise produce plausible numbers that pass validation:
 *   • year to date ≥ the month, for apartments and land in Amman and in the other governorates;
 *   • the three apartment size bands (year to date, whole country) add up to Amman + other governorates year-to-date apartments.
 * Throws when they don't reconcile: the file is skipped and nothing of it is written.
 */
export function checkReconciles(rows: readonly Record<string, string>[]): void {
  const v = (geography: string, type: string, ptype: string): number => {
    const r = rows.find((x) => x.geography === geography && x.property_type === type && x.period_type === ptype && x.metric_code === "sales_count");
    if (!r) throw new Error(`reconcile: missing ${geography} ${type} ${ptype}`);
    return Number(r.value);
  };
  for (const g of ["Amman", "Other governorates"]) {
    for (const t of ["apartment", "land"]) {
      if (v(g, t, "ytd") < v(g, t, "month")) throw new Error(`does not reconcile: ${g} ${t} year to date (${v(g, t, "ytd")}) < the month (${v(g, t, "month")}); columns misread?`);
    }
  }
  const bands = v("Jordan", "apartment_lt120m2", "ytd") + v("Jordan", "apartment_120_150m2", "ytd") + v("Jordan", "apartment_gt150m2", "ytd");
  const apartments = v("Amman", "apartment", "ytd") + v("Other governorates", "apartment", "ytd");
  if (bands !== apartments) throw new Error(`does not reconcile: size bands add up to ${bands}, governorates to ${apartments} year-to-date apartments; columns misread?`);
}

/** Text of a PDF through poppler's `pdftotext -layout` (a system tool: install `poppler-utils` on the server). */
export async function pdfToText(bytes: Buffer): Promise<string> {
  const { stdout } = await new Promise<{ stdout: string }>((resolve, reject) => {
    const child = execFile("pdftotext", ["-layout", "-", "-"], { maxBuffer: 32 * 1024 * 1024, encoding: "utf8" }, (err, stdout) => (err ? reject(err) : resolve({ stdout })));
    child.stdin?.end(bytes);
  });
  return stdout;
}

/** "Mon, 02 Sep 2024 10:00:00 GMT" → "2024-09-02" (UTC); "" when absent or unreadable. */
export function httpDate(value: string | null | undefined): string {
  if (!value) return "";
  const t = Date.parse(value);
  return Number.isNaN(t) ? "" : new Date(t).toISOString().slice(0, 10);
}

/**
 * Finds the report PDFs linked from the listing page (`OFFICIAL_DLS_LISTING_URL`), downloads those not seen before, and
 * parses each one on its own: a file that cannot be downloaded or read comes back with its `error` and does not stop the
 * others. `published_at` is the report file's own date (the server's `Last-Modified`), empty when the server gives none —
 * never the fetch date; `collected_at` is the fetch date.
 */
export function dlsMonthlyFetcher(opts: { listingUrl: string | undefined; extract?: (bytes: Buffer) => Promise<string> }): Fetcher {
  return {
    sourceCode: DLS_SOURCE,
    async fetch({ http, now, knownHashes }): Promise<FetchResult> {
      if (!opts.listingUrl) throw new Error("OFFICIAL_DLS_LISTING_URL is not set");
      const listing = await get(http, opts.listingUrl);
      const origin = new URL(opts.listingUrl).origin;
      const urls = [...new Set([...listing.text().matchAll(DLS_FILE_URL)].map((m) => `${origin}${m[0]}`))];
      if (urls.length === 0) throw new Error("no report links on the listing page");
      const extract = opts.extract ?? pdfToText;
      const files: FetchResult["files"] = [];
      const { createHash } = await import("node:crypto");
      const collectedAt = now.toISOString().slice(0, 10);
      for (const url of urls) {
        let bytes: Buffer = Buffer.alloc(0);
        try {
          const res = await get(http, url);
          bytes = res.bytes;
          if (knownHashes.has(createHash("sha256").update(bytes).digest("hex"))) continue;
          const rows = parseDlsText(await extract(bytes), { url, publishedAt: httpDate(res.header?.("last-modified")), collectedAt });
          files.push({ url, bytes, extension: "pdf", records: rows.map((r) => Object.fromEntries(STATS_COLUMNS.map((k) => [k, r[k] ?? ""]))) });
        } catch (error) {
          files.push({ url, bytes, extension: "pdf", error: (error as Error).message.slice(0, 200) });
        }
      }
      return { files };
    },
  };
}

async function get(http: HttpClient, url: string) {
  const res = await http.get(url);
  if (res.status !== 200) throw new Error(`${url} answered ${res.status}`);
  return res;
}

