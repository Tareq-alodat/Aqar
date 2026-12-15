import { describe, expect, it } from "vitest";
import ar from "../../../../kernel/i18n/ar.json";
import en from "../../../../kernel/i18n/en.json";
import { confidenceBars, indicatorScale, shownClassification, type PriceIndicatorData } from "./priceIndicator";

const base: PriceIndicatorData = { confidence: "high", range: { low: 100, high: 130 }, classification: "within", basis: { kind: "asking", count: 20, updatedAt: "2026-12-01T00:00:00Z" } };

/** SPEC §28.2 / §14.3: the indicator's wording and display rules. */
describe("price indicator", () => {
  it("draws 3 / 2 / 1 / 0 confidence bars", () => {
    expect(["high", "medium", "low", "insufficient"].map((c) => confidenceBars(c as PriceIndicatorData["confidence"]))).toEqual([3, 2, 1, 0]);
  });

  it("classifies only at high or medium confidence, with a range", () => {
    expect(shownClassification(base)).toBe("within");
    expect(shownClassification({ ...base, confidence: "medium", classification: "below" })).toBe("below");
    expect(shownClassification({ ...base, confidence: "low" })).toBeNull();
    expect(shownClassification({ ...base, confidence: "insufficient", range: null })).toBeNull();
    expect(shownClassification({ ...base, range: null })).toBeNull();
  });

  it("keeps the band and the marker inside the track, in order", () => {
    for (const asking of [60, 100, 115, 130, 200]) {
      const s = indicatorScale(asking, { low: 100, high: 130 });
      expect(s.min).toBeLessThanOrEqual(Math.min(100, asking));
      expect(s.max).toBeGreaterThanOrEqual(Math.max(130, asking));
      for (const v of [s.bandStart, s.bandEnd, s.marker]) {
        expect(v).toBeGreaterThan(0);
        expect(v).toBeLessThan(100);
      }
      expect(s.bandStart).toBeLessThan(s.bandEnd);
    }
    expect(indicatorScale(119_000, { low: 104_000, high: 131_000 })).toMatchObject({ min: 97_000, max: 140_000 });
  });

  it("uses only the neutral words and says it is a reference estimate (never 'market price' or 'opportunity')", () => {
    expect(ar.detail.indicator.class).toEqual({ within: "ضمن النطاق", below: "أقل من النطاق", above: "أعلى من النطاق" });
    expect(ar.detail.indicator.title).toBe("مؤشر أسعار العرض");
    expect(en.detail.indicator.title).toBe("Asking-price index");
    expect(en.detail.indicator.disclaimer).toMatch(/reference estimate, not an official valuation/i);
    const all = JSON.stringify([ar.detail.indicator, en.detail.indicator]);
    expect(all).not.toMatch(/market price|opportunity|فرصة|سعر السوق/i);
  });
});
