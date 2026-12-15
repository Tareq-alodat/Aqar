import { describe, expect, it } from "vitest";
import { outranks, precedence, SOURCE_KINDS } from "./precedence";
import { assertValuationInputTier } from "./valuationGuard";

describe("source precedence (SPEC §40.15)", () => {
  it("official_pdf = official_api > official_site > secondary_press > aggregator > manual", () => {
    expect(precedence("official_pdf")).toBe(precedence("official_api"));
    const order = ["official_pdf", "official_site", "secondary_press", "aggregator", "manual"] as const;
    for (let i = 0; i < order.length - 1; i++) expect(outranks(order[i]!, order[i + 1]!)).toBe(true);
    expect(outranks("official_pdf", "official_api")).toBe(false);
    expect(outranks("official_api", "official_pdf")).toBe(false);
    expect(outranks("manual", "official_site")).toBe(false);
    expect(SOURCE_KINDS).toHaveLength(6);
  });
});

describe("valuation guard", () => {
  it("only T1, T2 and T5 may be a valuation observation; T3 aggregates, T4 geodata and T6 estimates never", () => {
    for (const t of ["T1", "T2", "T5"]) expect(() => assertValuationInputTier(t)).not.toThrow();
    for (const t of ["T3", "T4", "T6"]) expect(() => assertValuationInputTier(t)).toThrow(/not a valuation observation/);
  });
});
