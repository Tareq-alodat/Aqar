import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseDlsText } from "./fetchers/dlsMonthly";

/**
 * The real August 2024 DLS report (https://portal.jordan.gov.jo/OD/files/6920.pdf), saved as fixtures/6920.pdf, read
 * with poppler's `pdftotext -layout` as in production. Skipped only on a machine without `pdftotext`; in CI (which
 * installs it) it always runs, and fails if the tool is missing.
 * The expected numbers are the report's own tables 3, 4 and 5 (and its text).
 */
const pdf = path.join(__dirname, "fixtures/6920.pdf");
const hasTool = (() => {
  try {
    execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasTool && process.env.CI !== "true")("DLS parser on the real August 2024 report", () => {
  it("reads tables 3, 4 and 5 as published: 11 rows for August 2024", () => {
    const text = execFileSync("pdftotext", ["-layout", pdf, "-"], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    const rows = parseDlsText(text, { url: "https://portal.jordan.gov.jo/OD/files/6920.pdf", publishedAt: "2024-09-09", collectedAt: "2026-12-12" });
    const v = (g: string, t: string, p: string) => Number(rows.find((r) => r.geography === g && r.property_type === t && r.period_type === p)!.value);
    expect(rows).toHaveLength(11);
    expect(new Set(rows.map((r) => r.period_end))).toEqual(new Set(["2024-08-31"]));
    // table 3, the first eight months of 2024
    expect([v("Amman", "apartment", "ytd"), v("Amman", "land", "ytd")]).toEqual([15558, 21501]);
    expect([v("Other governorates", "apartment", "ytd"), v("Other governorates", "land", "ytd")]).toEqual([8105, 53622]);
    // table 4, August 2024
    expect([v("Amman", "apartment", "month"), v("Amman", "land", "month")]).toEqual([2672, 3507]);
    expect([v("Other governorates", "apartment", "month"), v("Other governorates", "land", "month")]).toEqual([1356, 8445]);
    // table 5, apartments by size, the first eight months of 2024
    expect([v("Jordan", "apartment_lt120m2", "ytd"), v("Jordan", "apartment_120_150m2", "ytd"), v("Jordan", "apartment_gt150m2", "ytd")]).toEqual([7087, 6378, 10198]);
  });
});
