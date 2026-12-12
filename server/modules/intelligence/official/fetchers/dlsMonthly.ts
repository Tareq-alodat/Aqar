import { execFile } from "node:child_process";
import type { Fetcher, FetchResult, HttpClient } from "../ingest";
import { STATS_COLUMNS } from "../schema";


/**
 * DLS monthly market report (SPEC §40.15 (a)): `portal.jordan.gov.jo/OD/files/<id>.pdf`.
 *
 * ⚠ **The table layout assumed by `parseDlsText` is NOT verified against a real report**: the host could not be reached
 * from the build environment. The unit tests run on a synthetic text fixture in the assumed layout, and
 * `dlsMonthly.real.test.ts` runs on `fixtures/6920.pdf` (the August 2024 report) as soon as that file is present. Until
 * that test passes, leave `OFFICIAL_STATS_INGEST` off.
 */

export const DLS_SOURCE = "DLS_MONTHLY";
export const DLS_FILE_URL = /\/OD\/files\/(\d+)\.pdf/g;

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
/** Western digits, no thousands separators. */
export const toWesternDigits = (s: string): string => s.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d))).replace(/[٬،]/g, ",");

const MONTHS: Array<[RegExp, number]> = [
  [/كانون\s*الثاني|يناير|january/i, 1], [/شباط|فبراير|february/i, 2], [/آذار|اذار|مارس|march/i, 3], [/نيسان|أبريل|ابريل|april/i, 4],
  [/أيار|ايار|مايو|may/i, 5], [/حزيران|يونيو|june/i, 6], [/تموز|يوليو|july/i, 7], [/آب|اب\b|أغسطس|اغسطس|august/i, 8],
  [/أيلول|ايلول|سبتمبر|september/i, 9], [/تشرين\s*الأول|تشرين\s*الاول|أكتوبر|اكتوبر|october/i, 10], [/تشرين\s*الثاني|نوفمبر|november/i, 11], [/كانون\s*الأول|كانون\s*الاول|ديسمبر|december/i, 12],
];

/** The report month from its text ("آب 2024" / "August 2024"). null when it cannot be told. */
export function detectPeriod(text: string): { year: number; month: number } | null {
  const t = toWesternDigits(text);
  const year = /\b(20\d{2})\b/.exec(t)?.[1];
  if (!year) return null;
  const head = t.slice(0, 1500);
  for (const [re, month] of MONTHS) if (re.test(head)) return { year: +year, month };
  return null;
}

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const pad = (n: number) => String(n).padStart(2, "0");
const numbersIn = (line: string): number[] => (toWesternDigits(line).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((x) => Number(x.replace(/,/g, "")));

interface Ctx { url: string; publishedAt: string; collectedAt: string }

const base = (c: Ctx, period: { year: number; month: number }) => ({
  country_code: "JO", source_code: DLS_SOURCE, publisher: "دائرة الأراضي والمساحة", source_url: c.url, source_kind: "official_pdf",
  unit: "count", change_pct: "", change_vs: "", derivation: "reported", derivation_note: "", verification_tier: "T3",
  verification_note: "رقم رسمي من التقرير الشهري للدائرة (جلب آلي، بانتظار الاعتماد)", published_at: c.publishedAt, collected_at: c.collectedAt,
  _ytd: `${period.year}-01-01`, _end: `${period.year}-${pad(period.month)}-${pad(lastDay(period.year, period.month))}`, _start: `${period.year}-${pad(period.month)}-01`,
});

/**
 * Parses the text of the report (`pdftotext -layout`). Expected layout (assumption, see the header):
 *
 *   • a governorate table whose rows start with "عمان" and "باقي المحافظات" and hold four numbers:
 *     month apartments, month land, year-to-date apartments, year-to-date land;
 *   • three apartment-size rows ("أقل من 120", "120 - 150", "أكثر من 150") each with the year-to-date count.
 *
 * Anything that does not match throws: the caller writes nothing.
 */
export function parseDlsText(text: string, c: Ctx): Record<string, string>[] {
  const period = detectPeriod(text);
  if (!period) throw new Error("cannot tell the report month");
  const b = base(c, period);
  const lines = text.split(/\r?\n/);
  const rows: Record<string, string>[] = [];
  const push = (v: { metric: string; ar: string; en: string; level: string; geography: string; type: string; ptype: "month" | "ytd"; value: number }) =>
    rows.push({
      country_code: b.country_code, source_code: b.source_code, publisher: b.publisher, source_url: b.source_url, source_kind: b.source_kind,
      metric_code: v.metric, metric_ar: v.ar, metric_en: v.en, geography_level: v.level, geography: v.geography, property_type: v.type,
      period_type: v.ptype, period_start: v.ptype === "ytd" ? b._ytd : b._start, period_end: b._end, value: String(v.value), unit: b.unit,
      change_pct: "", change_vs: "", derivation: "reported", derivation_note: "", verification_tier: "T3", verification_note: b.verification_note,
      published_at: b.published_at, collected_at: b.collected_at,
    });

  const find = (re: RegExp) => lines.find((l) => re.test(toWesternDigits(l)));
  const gov = (re: RegExp, level: string, geography: string) => {
    const nums = numbersIn(find(re) ?? "");
    if (nums.length < 4) throw new Error(`governorate row not found or incomplete: ${re}`);
    const [mApt, mLand, yApt, yLand] = nums.slice(-4) as [number, number, number, number];
    for (const [ptype, apt, land] of [["month", mApt, mLand], ["ytd", yApt, yLand]] as const) {
      push({ metric: "sales_count", ar: "عدد البيوع", en: "Number of sales", level, geography, type: "apartment", ptype, value: apt });
      push({ metric: "sales_count", ar: "عدد البيوع", en: "Number of sales", level, geography, type: "land", ptype, value: land });
    }
  };
  gov(/^\s*عمان(?=\s|$)/, "governorate", "Amman");
  gov(/^\s*باقي\s+المحافظات/, "governorate_group", "Other governorates");

  const band = (re: RegExp, type: string) => {
    const nums = numbersIn(find(re) ?? "");
    const v = nums.at(-1);
    if (nums.length === 0 || v === undefined) throw new Error(`apartment size row not found: ${re}`);
    push({ metric: "sales_count", ar: "عدد بيوع الشقق حسب المساحة", en: "Apartment sales by size", level: "country", geography: "Jordan", type, ptype: "ytd", value: v });
  };
  band(/أقل\s+من\s+120/, "apartment_lt120m2");
  band(/120\s*[-–]\s*150/, "apartment_120_150m2");
  band(/أكثر\s+من\s+150/, "apartment_gt150m2");
  return rows;
}

/** Text of a PDF through poppler's `pdftotext -layout` (a system tool: install `poppler-utils` on the server). */
export async function pdfToText(bytes: Buffer): Promise<string> {
  const { stdout } = await new Promise<{ stdout: string }>((resolve, reject) => {
    const child = execFile("pdftotext", ["-layout", "-", "-"], { maxBuffer: 32 * 1024 * 1024, encoding: "utf8" }, (err, stdout) => (err ? reject(err) : resolve({ stdout })));
    child.stdin?.end(bytes);
  });
  return stdout;
}

/**
 * Finds the report PDFs linked from the listing page (`OFFICIAL_DLS_LISTING_URL`), downloads those not seen before,
 * keeps the original and parses its tables.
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
      const records: Record<string, string>[] = [];
      const files: FetchResult["files"] = [];
      const { createHash } = await import("node:crypto");
      for (const url of urls) {
        const res = await get(http, url);
        if (knownHashes.has(createHash("sha256").update(res.bytes).digest("hex"))) continue;
        const rows = parseDlsText(await extract(res.bytes), { url, publishedAt: now.toISOString().slice(0, 10), collectedAt: now.toISOString().slice(0, 10) });
        records.push(...rows);
        files.push({ url, bytes: res.bytes, extension: "pdf" });
      }
      return { records: records.map((r) => Object.fromEntries(STATS_COLUMNS.map((k) => [k, r[k] ?? ""]))), files };
    },
  };
}

async function get(http: HttpClient, url: string) {
  const res = await http.get(url);
  if (res.status !== 200) throw new Error(`${url} answered ${res.status}`);
  return res;
}

