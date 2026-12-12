import { describe, expect, it } from "vitest";
import { officialFetchers } from "./fetchers";
import { ingestStartupProblems } from "./http";

/** Which fetchers the scheduled ingestion runs (SPEC §40.15): DLS always, the others only when their URL is set. */
describe("official fetchers", () => {
  const base = { OFFICIAL_DLS_LISTING_URL: "https://portal.jordan.gov.jo/OD/list", OFFICIAL_STATS_MAX_DOWNLOAD_MB: 25 };
  it("runs DLS only, when no other URL is set", () => {
    expect(officialFetchers(base).map((f) => f.sourceCode)).toEqual(["DLS_MONTHLY"]);
  });
  it("adds the DoS and CBJ fetchers when their URLs are set; there is no CKAN fetcher (DLS_REPI)", () => {
    const all = officialFetchers({
      ...base,
      OFFICIAL_DOS_PXWEB_URL: "https://jorinfo.dos.gov.jo/Databank/api/v1/en/DOS_Database",
      OFFICIAL_CBJ_BULLETIN_URL: "https://www.cbj.gov.jo/AR/List/bulletin",
      OFFICIAL_CBJ_RPI_URL: "https://www.cbj.gov.jo/AR/List/rpi",
    });
    expect(all.map((f) => f.sourceCode)).toEqual(["DLS_MONTHLY", "DOS_CPI_RENT", "DOS_PERMITS", "CBJ_RATES", "CBJ_RPI"]);
    expect(all.some((f) => f.sourceCode === "DLS_REPI")).toBe(false);
  });
  it("refuses to start with a fetcher URL that is not https", async () => {
    const yes = async () => true;
    expect(await ingestStartupProblems({ ...base, OFFICIAL_CBJ_RPI_URL: "http://www.cbj.gov.jo/x" }, yes)).toEqual(["OFFICIAL_CBJ_RPI_URL must be an https:// URL."]);
    expect(await ingestStartupProblems({ ...base, OFFICIAL_DOS_PXWEB_URL: "https://jorinfo.dos.gov.jo/x" }, yes)).toEqual([]);
  });
});
