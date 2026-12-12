import { describe, expect, it } from "vitest";
import { createIngestHttpClient, ingestStartupProblems } from "./http";

/** The ingest HTTP client's size cap and the startup checks when OFFICIAL_STATS_INGEST=true (SPEC §40.15). */

const response = (body: Uint8Array, headers: Record<string, string> = {}) =>
  new Response(new ReadableStream({ start: (c) => { c.enqueue(body); c.close(); } }), { status: 200, headers });

describe("ingest HTTP client", () => {
  it("returns the bytes, the status and the headers under the cap", async () => {
    const http = createIngestHttpClient({ maxBytes: 10, fetchImpl: async () => response(new TextEncoder().encode("hello"), { "last-modified": "Mon, 09 Sep 2024 08:30:00 GMT" }) });
    const r = await http.get("https://example.org/a.pdf");
    expect([r.status, r.text(), r.header?.("last-modified")]).toEqual([200, "hello", "Mon, 09 Sep 2024 08:30:00 GMT"]);
  });
  it("refuses a download whose Content-Length is over the cap, before reading it", async () => {
    const http = createIngestHttpClient({ maxBytes: 10, fetchImpl: async () => response(new Uint8Array(5), { "content-length": "11" }) });
    await expect(http.get("https://example.org/big.pdf")).rejects.toThrow(/over the 10-byte cap/);
  });
  it("POSTs a body with its content type, under the same cap", async () => {
    const seen: Array<{ method?: string; body?: unknown; type?: string | null }> = [];
    const http = createIngestHttpClient({
      maxBytes: 10,
      fetchImpl: async (_url, init) => {
        seen.push({ method: init?.method, body: init?.body, type: new Headers(init?.headers).get("content-type") });
        return response(new TextEncoder().encode("{}"));
      },
    });
    const r = await http.post!("https://example.org/api", '{"query":[]}', "application/json");
    expect([r.status, r.text()]).toEqual([200, "{}"]);
    expect(seen).toEqual([{ method: "POST", body: '{"query":[]}', type: "application/json" }]);
    const big = createIngestHttpClient({ maxBytes: 10, fetchImpl: async () => response(new Uint8Array(11)) });
    await expect(big.post!("https://example.org/api", "{}", "application/json")).rejects.toThrow(/over the 10-byte cap/);
  });
  it("cuts off a body that grows over the cap without (or despite) a Content-Length", async () => {
    const http = createIngestHttpClient({ maxBytes: 10, fetchImpl: async () => response(new Uint8Array(11)) });
    await expect(http.get("https://example.org/endless")).rejects.toThrow(/over the 10-byte cap/);
  });
});

describe("startup checks when the ingest is on", () => {
  const yes = async () => true;
  it("are empty when everything is set", async () => {
    expect(await ingestStartupProblems({ OFFICIAL_DLS_LISTING_URL: "https://portal.jordan.gov.jo/OD/list", OFFICIAL_STATS_MAX_DOWNLOAD_MB: 25 }, yes)).toEqual([]);
  });
  it("name a missing or non-https listing URL, a bad cap and a missing pdftotext", async () => {
    expect(await ingestStartupProblems({ OFFICIAL_STATS_MAX_DOWNLOAD_MB: 25 }, yes)).toEqual([expect.stringContaining("OFFICIAL_DLS_LISTING_URL must be set")]);
    expect(await ingestStartupProblems({ OFFICIAL_DLS_LISTING_URL: "http://x.org", OFFICIAL_STATS_MAX_DOWNLOAD_MB: 25 }, yes)).toEqual([expect.stringContaining("https://")]);
    expect(await ingestStartupProblems({ OFFICIAL_DLS_LISTING_URL: "https://x.org", OFFICIAL_STATS_MAX_DOWNLOAD_MB: 0 }, async () => false)).toEqual([
      expect.stringContaining("OFFICIAL_STATS_MAX_DOWNLOAD_MB"),
      expect.stringContaining("pdftotext"),
    ]);
  });
});
