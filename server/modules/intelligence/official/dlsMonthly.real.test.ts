import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseDlsText } from "./fetchers/dlsMonthly";

/**
 * The real August 2024 DLS report (https://portal.jordan.gov.jo/OD/files/6920.pdf), saved as fixtures/6920.pdf.
 * The file is NOT in the repository yet: the build environment could not download it (the host resets the connection).
 * Until it is added this test is skipped, and the DLS fetcher must stay off in production (OFFICIAL_STATS_INGEST=false)
 * because its layout assumption is unproven. Add the file, run this test, and fix `parseDlsText` if it fails.
 */
const pdf = path.join(__dirname, "fixtures/6920.pdf");
const hasPdf = existsSync(pdf);
const hasTool = (() => {
  try {
    execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasPdf || !hasTool)("DLS parser on the real August 2024 report", () => {
  it("year to date and size bands match the published numbers", () => {
    const text = execFileSync("pdftotext", ["-layout", pdf, "-"], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    const rows = parseDlsText(text, { url: "https://portal.jordan.gov.jo/OD/files/6920.pdf", publishedAt: "2024-09-09", collectedAt: "2026-12-12" });
    const v = (g: string, t: string, p: string) => Number(rows.find((r) => r.geography === g && r.property_type === t && r.period_type === p)!.value);
    expect([v("Amman", "apartment", "ytd"), v("Amman", "land", "ytd")]).toEqual([15558, 21501]);
    expect([v("Other governorates", "apartment", "ytd"), v("Other governorates", "land", "ytd")]).toEqual([8105, 53622]);
    expect([v("Jordan", "apartment_lt120m2", "ytd"), v("Jordan", "apartment_120_150m2", "ytd"), v("Jordan", "apartment_gt150m2", "ytd")]).toEqual([7087, 6378, 10198]);
  });
});
