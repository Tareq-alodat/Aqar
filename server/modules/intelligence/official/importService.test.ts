import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import { validateStatsCsv } from "./importService";
import { normaliseDate, registryRowSchema, STATS_COLUMNS, statsRowSchema } from "./schema";

const SEED = path.resolve(__dirname, "../../../../docs/intelligence/seed");
const seed = (f: string) => readFileSync(path.join(SEED, f), "utf8");

const valid: Record<string, string> = {
  country_code: "JO", source_code: "DLS_MONTHLY", publisher: "دائرة الأراضي والمساحة", source_url: "https://example.org/r.pdf", source_kind: "official_pdf",
  metric_code: "sales_count", metric_ar: "عدد البيوع", metric_en: "Sales", geography_level: "governorate", geography: "Amman", property_type: "apartment",
  period_type: "month", period_start: "2024-08-01", period_end: "2024-08-31", value: "2672", unit: "count", change_pct: "", change_vs: "",
  derivation: "reported", derivation_note: "", verification_tier: "T3", verification_note: "", published_at: "2024-09-09", collected_at: "2026-12-12",
};
const csvOf = (rows: Record<string, string>[]) => [STATS_COLUMNS.join(","), ...rows.map((r) => STATS_COLUMNS.map((c) => `"${(r[c] ?? "").replace(/"/g, '""')}"`).join(","))].join("\r\n");

describe("CSV reader", () => {
  it("handles a BOM, quotes, doubled quotes, commas and newlines inside fields, and CRLF", () => {
    const rows = parseCsv('﻿a,b,c\r\n1,"x, y","say ""hi"""\r\n"multi\nline",2,\r\n');
    expect(rows).toEqual([{ a: "1", b: "x, y", c: 'say "hi"' }, { a: "multi\nline", b: "2", c: "" }]);
  });
  it("reads UTF-8 with and without a BOM the same", () => {
    expect(parseCsv("a\nعمّان")).toEqual(parseCsv("﻿a\nعمّان"));
  });
  it("ignores blank lines", () => {
    expect(parseCsv("a,b\n\n1,2\n\n")).toEqual([{ a: "1", b: "2" }]);
  });
});

describe("dates", () => {
  it("accepts YYYY-MM-DD, YYYY-MM (first of the month) and YYYY (1 January); rejects the impossible", () => {
    expect(normaliseDate("2024-08-31")).toBe("2024-08-31");
    expect(normaliseDate("2026-11")).toBe("2026-11-01");
    expect(normaliseDate("2021")).toBe("2021-01-01");
    expect(normaliseDate("2024-02-30")).toBeNull();
    expect(normaliseDate("2024-13")).toBeNull();
    expect(normaliseDate("yesterday")).toBeNull();
  });
});

describe("row validation (SPEC §40.15)", () => {
  it("accepts a good row and turns blanks into null", () => {
    const r = statsRowSchema.parse(valid);
    expect(r.value).toBe(2672);
    expect(r.change_pct).toBeNull();
    expect(r.derivation_note).toBeNull();
  });
  it("a null value is allowed", () => {
    expect(statsRowSchema.parse({ ...valid, value: "" }).value).toBeNull();
  });
  it("a derived row needs its derivation note", () => {
    expect(statsRowSchema.safeParse({ ...valid, derivation: "derived" }).success).toBe(false);
    expect(statsRowSchema.safeParse({ ...valid, derivation: "derived", derivation_note: "4-month 1984 − Jan 513 − Apr 573" }).success).toBe(true);
  });
  it.each([
    ["source_kind", "blog"], ["period_type", "week"], ["verification_tier", "T9"], ["derivation", "guessed"], ["metric_code", "Sales Count"],
    ["country_code", "jo"], ["value", "12 million"], ["period_start", "2024-02-30"], ["unit", ""],
  ])("rejects a bad %s", (field, bad) => {
    expect(statsRowSchema.safeParse({ ...valid, [field]: bad }).success).toBe(false);
  });
  it("rejects an end before the start", () => {
    expect(statsRowSchema.safeParse({ ...valid, period_start: "2024-09-01", period_end: "2024-08-31" }).success).toBe(false);
  });
  it("reports the reason, the line, duplicates and a missing column", () => {
    const { rows, report } = validateStatsCsv(csvOf([valid, { ...valid, metric_code: "BAD CODE" }, valid]));
    expect(rows).toHaveLength(1);
    expect(report.invalid).toEqual([
      { line: 3, reason: expect.stringContaining("metric_code") },
      { line: 4, reason: "duplicate of line 2 (same unique key)" },
    ]);
    const missing = validateStatsCsv("country_code,source_code\nJO,X");
    expect(missing.report.invalid[0]!.reason).toContain("missing columns");
  });
});

describe("the seed files in docs/intelligence/seed", () => {
  it("the template is header-only with exactly the schema's columns", () => {
    const header = seed("official_market_stats_template.csv").replace(/^\uFEFF/, "").split(/\r?\n/)[0]!.split(",");
    expect(header).toEqual([...STATS_COLUMNS]);
    expect(validateStatsCsv(seed("official_market_stats_template.csv")).report.total).toBe(0);
  });
  it("every row of the three data files is valid except the empty housing-loan placeholder", () => {
    const out = ["jo_dls_monthly_market.csv", "jo_dos_building_permits.csv", "jo_macro_indicators.csv"].map((f) => ({ f, ...validateStatsCsv(seed(f)) }));
    const invalid = out.flatMap((o) => o.report.invalid.map((i) => `${o.f}:${i.line}`));
    expect(out.map((o) => o.report.total)).toEqual([72, 9, 4]);
    // The placeholder has no period, no value and no derivation: refused, with the reason in the report.
    expect(invalid).toEqual(["jo_macro_indicators.csv:5"]);
    expect(out[2]!.report.invalid[0]!.reason).toMatch(/period_start/);
  });
  it("the registry rows are valid", () => {
    const rows = parseCsv(seed("source_registry.csv"));
    expect(rows).toHaveLength(13);
    for (const r of rows) expect(registryRowSchema.safeParse(r).success, r.source_code).toBe(true);
  });
});
