import { createHash } from "node:crypto";
import type { HttpClient, HttpResponse } from "../ingest";
import { STATS_COLUMNS } from "../schema";

/** Shared pieces of the official-statistics fetchers (SPEC §40.15). */

export const pad = (n: number): string => String(n).padStart(2, "0");
export const lastDay = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** The calendar month as plain date strings (no time zone involved). */
export const monthSpan = (y: number, m: number) => ({ start: `${y}-${pad(m)}-01`, end: `${y}-${pad(m)}-${pad(lastDay(y, m))}` });
export const quarterSpan = (y: number, q: number) => ({ start: `${y}-${pad(3 * q - 2)}-01`, end: `${y}-${pad(3 * q)}-${pad(lastDay(y, 3 * q))}` });
export const yearSpan = (y: number) => ({ start: `${y}-01-01`, end: `${y}-12-31` });

export const sha256 = (b: Buffer): string => createHash("sha256").update(b).digest("hex");

/** "Mon, 02 Sep 2024 10:00:00 GMT" → "2024-09-02" (UTC); "" when absent or unreadable. */
export function httpDate(value: string | null | undefined): string {
  if (!value) return "";
  const t = Date.parse(value);
  return Number.isNaN(t) ? "" : new Date(t).toISOString().slice(0, 10);
}

export async function getOk(http: HttpClient, url: string): Promise<HttpResponse> {
  const res = await http.get(url);
  if (res.status !== 200) throw new Error(`${url} answered ${res.status}`);
  return res;
}

export async function postOk(http: HttpClient, url: string, body: unknown): Promise<HttpResponse> {
  if (!http.post) throw new Error("the HTTP client cannot POST");
  const res = await http.post(url, JSON.stringify(body), "application/json");
  if (res.status !== 200) throw new Error(`${url} answered ${res.status}`);
  return res;
}

/** One statistics row with every column of the CSV template (strings), so it goes through the same validation as an upload. */
export type StatRecord = Record<(typeof STATS_COLUMNS)[number], string>;
export function statRecord(r: Partial<StatRecord> & Pick<StatRecord, "source_code" | "metric_code" | "period_type" | "period_start" | "period_end" | "value">): StatRecord {
  const defaults: Partial<StatRecord> = { country_code: "JO", derivation: "reported", verification_tier: "T3" };
  return Object.fromEntries(STATS_COLUMNS.map((k) => [k, r[k] ?? defaults[k] ?? ""])) as StatRecord;
}

/** Links to .xlsx files on a CBJ list page (`href='/ebv4.0/root_storage/…/x.xlsx'`), absolute and de-duplicated, in page order. */
export function xlsxLinks(html: string, pageUrl: string): string[] {
  const urls = [...html.matchAll(/href\s*=\s*["']([^"']+?\.xlsx)["']/gi)].map((m) => new URL(m[1]!.replace(/&amp;/g, "&"), pageUrl).href);
  return [...new Set(urls)];
}

/** The file name of a URL, percent-decoded ("…/إحصاءات_شركات_الإيداع-8.xlsx" → "إحصاءات_شركات_الإيداع-8.xlsx"). */
export const fileNameOf = (url: string): string => {
  const last = new URL(url).pathname.split("/").at(-1) ?? "";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
};

/** Round for storage: index values and rates keep 6 decimals (numeric(18,6)). */
export const num6 = (v: number): string => String(Math.round(v * 1e6) / 1e6);
