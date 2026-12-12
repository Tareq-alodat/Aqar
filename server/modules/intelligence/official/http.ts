import { execFile } from "node:child_process";
import type { HttpClient } from "./ingest";

/**
 * The HTTP client of the scheduled ingestion (SPEC §40.15): a timeout and a hard size cap per download. The cap is checked
 * on `Content-Length` before reading and again while the body streams, so a huge or endless response is cut off.
 */
export function createIngestHttpClient(opts: { maxBytes: number; timeoutMs?: number; fetchImpl?: typeof fetch }): HttpClient {
  const doFetch = opts.fetchImpl ?? fetch;
  const request = async (url: string, init: { method: string; body?: string; contentType?: string }) => {
    const headers: Record<string, string> = { "user-agent": "AqarestOfficialStats/1.0" };
    if (init.contentType) headers["content-type"] = init.contentType;
    const res = await doFetch(url, { method: init.method, body: init.body, signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000), headers });
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > opts.maxBytes) throw new Error(`${url} is ${declared} bytes, over the ${opts.maxBytes}-byte cap`);
    const chunks: Buffer[] = [];
    let size = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > opts.maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new Error(`${url} is over the ${opts.maxBytes}-byte cap`);
        }
        chunks.push(Buffer.from(value));
      }
    }
    const bytes = Buffer.concat(chunks);
    return { status: res.status, bytes, text: () => bytes.toString("utf8"), header: (name: string) => res.headers.get(name) };
  };
  return {
    get: (url) => request(url, { method: "GET" }),
    post: (url, body, contentType) => request(url, { method: "POST", body, contentType }),
  };
}

/**
 * Startup checks when `OFFICIAL_STATS_INGEST=true`: the server refuses to start rather than fail every night. Returns the
 * problems (empty = ready). `hasPdftotext` is injectable for tests.
 */
export interface IngestEnv {
  OFFICIAL_DLS_LISTING_URL?: string;
  OFFICIAL_DOS_PXWEB_URL?: string;
  OFFICIAL_CBJ_BULLETIN_URL?: string;
  OFFICIAL_CBJ_RPI_URL?: string;
  OFFICIAL_STATS_MAX_DOWNLOAD_MB: number;
}
/** The optional fetcher URLs: a fetcher runs only when its URL is set, and a set URL must be https. */
export const OPTIONAL_FETCHER_URLS = ["OFFICIAL_DOS_PXWEB_URL", "OFFICIAL_CBJ_BULLETIN_URL", "OFFICIAL_CBJ_RPI_URL"] as const;

export async function ingestStartupProblems(env: IngestEnv, hasPdftotext: () => Promise<boolean> = pdftotextAvailable): Promise<string[]> {
  const problems: string[] = [];
  if (!env.OFFICIAL_DLS_LISTING_URL) problems.push("OFFICIAL_DLS_LISTING_URL must be set when OFFICIAL_STATS_INGEST=true (the page that links the DLS monthly report PDFs).");
  else if (!/^https:\/\//.test(env.OFFICIAL_DLS_LISTING_URL)) problems.push("OFFICIAL_DLS_LISTING_URL must be an https:// URL.");
  for (const k of OPTIONAL_FETCHER_URLS) if (env[k] && !/^https:\/\//.test(env[k])) problems.push(`${k} must be an https:// URL.`);
  if (!(env.OFFICIAL_STATS_MAX_DOWNLOAD_MB > 0)) problems.push("OFFICIAL_STATS_MAX_DOWNLOAD_MB must be a positive number.");
  if (!(await hasPdftotext())) problems.push("pdftotext (poppler-utils) is not installed; the DLS fetcher needs it.");
  return problems;
}

export function pdftotextAvailable(): Promise<boolean> {
  return new Promise((resolve) => execFile("pdftotext", ["-v"], (err) => resolve(!err)));
}
