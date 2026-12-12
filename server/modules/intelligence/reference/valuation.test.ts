import { describe, expect, it } from "vitest";
import { kishNeff, normalCdf, weightedMedian } from "./math";
import {
  adjustedLogPrice, askingToClosedGap, blend, closedFromAsking, comparablesValue, comparableWeight, conformalQuantile, effectiveQ, interval, intervalQ, priceLabel, askingEquivalent, reliability, shrinkArea, shrinkGap, tierWeight,
  type Comparable,
} from "./valuation";

describe("shrinkage", () => {
  it("α_a = n/(n+10)·ᾱ + 10/(n+10)·α_parent", () => {
    // n = 10: 0.5·5.0 + 0.5·4.0 = 4.5. n = 0: the parent. n = 90: 0.9·5 + 0.1·4 = 4.9.
    expect(shrinkArea(10, 5, 4)).toBeCloseTo(4.5, 12);
    expect(shrinkArea(0, 5, 4)).toBe(4);
    expect(shrinkArea(90, 5, 4)).toBeCloseTo(4.9, 12);
  });
  it("ĝ_a = n/(n+15)·g_a + 15/(n+15)·ĝ_parent", () => {
    // n = 15: 0.5·(−0.10) + 0.5·(−0.05) = −0.075.
    expect(shrinkGap(15, -0.1, -0.05)).toBeCloseTo(-0.075, 12);
  });
  it("g_a is the median log gap; y_close = y_ask + ĝ", () => {
    // ln(95/100) = −0.051293, ln(90/100) = −0.105361, ln(97/100) = −0.030459 → median −0.051293.
    expect(askingToClosedGap([{ close: 95, askLast: 100 }, { close: 90, askLast: 100 }, { close: 97, askLast: 100 }])).toBeCloseTo(-0.051293, 6);
    expect(closedFromAsking(Math.log(1000), -0.05)).toBeCloseTo(Math.log(1000) - 0.05, 12);
  });
});

describe("tiers", () => {
  it("T1 1.0, T2 0.8, T5 0.4; aggregates, open geodata and model estimates are never observations", () => {
    expect([tierWeight("T1"), tierWeight("T2"), tierWeight("T5")]).toEqual([1, 0.8, 0.4]);
    for (const t of ["T3", "T4", "T6"] as const) expect(() => tierWeight(t)).toThrow();
  });
});

describe("comparables", () => {
  const base = { distanceM: 0, area: 100, ageDays: 0, tier: "T1" as const };
  it("w_c multiplies distance, size, age and tier decay", () => {
    expect(comparableWeight(base, 100)).toBe(1);
    // 1000 m → e^−1; 180 days → e^−1; tier T5 0.4: e^−2·0.4 = 0.135335·0.4 = 0.054134.
    expect(comparableWeight({ ...base, distanceM: 1000, ageDays: 180, tier: "T5" }, 100)).toBeCloseTo(0.054134, 6);
    // double the size: e^(−ln2/0.15) = 2^(−6.6667) = 0.009843.
    expect(comparableWeight({ ...base, area: 200 }, 100)).toBeCloseTo(0.009843, 6);
  });
  it("adjusts each comparable to the subject and to today", () => {
    const c: Comparable = { price: 1_000_000, area: 100, distanceM: 0, ageDays: 0, tier: "T1", attrAdjust: 0.02, indexAdjust: -0.01 };
    expect(adjustedLogPrice(c, -0.05)).toBeCloseTo(Math.log(1_000_000) + 0.01, 12); // T1: a closed price, no gap
  });
  it("a T5 (asking) comparable enters only after the asking → closed gap ĝ (SPEC §40.2)", () => {
    const c: Comparable = { price: 1_000_000, area: 100, distanceM: 0, ageDays: 0, tier: "T5", attrAdjust: 0, indexAdjust: 0 };
    // ln P̂ = ln 1,000,000 + ĝ (−0.05) → P̂ = 1,000,000·e^−0.05 = 951,229.42.
    expect(Math.exp(adjustedLogPrice(c, -0.05))).toBeCloseTo(951229.42, 1);
    expect(comparablesValue(100, [c], -0.05).value).toBeCloseTo(951229.42, 1);
    // T2 is a closed reference deal: unchanged.
    expect(adjustedLogPrice({ ...c, tier: "T2" }, -0.05)).toBeCloseTo(Math.log(1_000_000), 12);
  });
  it("V_comps is the weighted median price per m² × the subject area; N_eff by Kish", () => {
    const comp = (price: number): Comparable => ({ price, area: 100, distanceM: 0, ageDays: 0, tier: "T1", attrAdjust: 0, indexAdjust: 0 });
    // equal weights → the middle value: 1,000,000 for a 100 m² subject. N_eff = 3.
    const r = comparablesValue(100, [comp(900_000), comp(1_000_000), comp(1_100_000)], -0.05);
    expect(r.value).toBeCloseTo(1_000_000, 4);
    expect(r.nEff).toBeCloseTo(3, 12);
  });
  it("Kish N_eff = (Σw)²/Σw²", () => {
    expect(kishNeff([1, 1, 1, 1])).toBeCloseTo(4, 12);
    // (1 + 1 + 0.5)² / (1 + 1 + 0.25) = 6.25 / 2.25 = 2.77778.
    expect(kishNeff([1, 1, 0.5])).toBeCloseTo(2.77778, 5);
    expect(kishNeff([])).toBe(0);
    // one dominant weight collapses N_eff toward 1.
    expect(kishNeff([100, 1])).toBeLessThan(1.03);
  });
  it("weighted median picks the value where half the weight is reached", () => {
    expect(weightedMedian([1, 2, 3], [1, 1, 1])).toBe(2);
    expect(weightedMedian([1, 2, 3], [5, 1, 1])).toBe(1); // 5 of 7 ≥ half already at the first value
  });
});

describe("blend", () => {
  it("ω = min(0.75, N_eff/8) in log space", () => {
    // N_eff = 8 → ω = 0.75 (capped): 16^0.75 · 1^0.25 = 8.
    expect(blend(16, 1, 8).value).toBeCloseTo(8, 10);
    expect(blend(16, 1, 100).omega).toBe(0.75);
    // N_eff = 4 → ω = 0.5: sqrt(4·1) = 2.
    expect(blend(4, 1, 4).value).toBeCloseTo(2, 12);
  });
});

describe("conformal interval", () => {
  it("q is the ⌈(n+1)·0.8⌉-th smallest absolute residual", () => {
    // n = 9: rank ⌈10·0.8⌉ = 8 → the 8th smallest = 0.08, whatever the input order.
    expect(conformalQuantile([0.05, 0.01, 0.09, 0.03, 0.07, 0.02, 0.08, 0.04, 0.06])).toBeCloseTo(0.08, 12);
    // n = 4: rank ⌈5·0.8⌉ = 4 → the largest. n = 1: rank min(1, 2) = 1.
    expect(conformalQuantile([0.4, 0.1, 0.3, 0.2])).toBe(0.4);
    expect(conformalQuantile([0.3])).toBe(0.3);
  });
  it("before 30 calibration deals q = 1.2816·max(σ, 0.10); from 30 the conformal quantile", () => {
    expect(intervalQ([0.1, 0.2], 0.05)).toBeCloseTo(0.12816, 12); // σ floored at 0.10
    expect(intervalQ([0.1, 0.2], 0.2)).toBeCloseTo(0.25632, 12); // 1.2816·0.2
    // 30 residuals 0.01 … 0.30 → rank ⌈31·0.8⌉ = ⌈24.8⌉ = 25 → 0.25.
    const r = Array.from({ length: 30 }, (_, i) => (i + 1) / 100);
    expect(intervalQ(r, 9)).toBeCloseTo(0.25, 12);
  });
  it("q_eff = q·sqrt(1 + 1/N_eff); interval [V·e^−q_eff, V·e^q_eff]", () => {
    // q = 0.2, N_eff = 3 → 0.2·sqrt(4/3) = 0.2·1.154701 = 0.230940.
    expect(effectiveQ(0.2, 3)).toBeCloseTo(0.23094, 5);
    // V = 1,000,000, q_eff = 0.2 → 818,730.75 … 1,221,402.76; W = 0.4.
    const iv = interval(1_000_000, 0.2);
    expect(iv.low).toBeCloseTo(818730.75, 1);
    expect(iv.high).toBeCloseTo(1221402.76, 1);
    expect(iv.width).toBeCloseTo(0.4, 12);
  });
  it("labels the asking price against the range (SPEC §28.2 wording); with ĝ = 0 the bounds are the interval's", () => {
    const iv = { low: 900, high: 1100 };
    expect(priceLabel(899, iv, 0)).toBe("below_range");
    expect(priceLabel(900, iv, 0)).toBe("within_range");
    expect(priceLabel(1100, iv, 0)).toBe("within_range");
    expect(priceLabel(1101, iv, 0)).toBe("above_range");
  });
  it("compares the asking price with the interval on the asking basis, V·e^−ĝ (regression: no 5 % push to 'above')", () => {
    // closed-price interval 900 … 1100, ĝ = −0.05 → asking bounds 900·e^0.05 = 946.14 … 1100·e^0.05 = 1156.39.
    const iv = { low: 900, high: 1100 };
    expect(askingEquivalent(1000, -0.05)).toBeCloseTo(1051.27, 2);
    expect(priceLabel(1150, iv, -0.05)).toBe("within_range"); // was "above_range" against the closed interval
    expect(priceLabel(1157, iv, -0.05)).toBe("above_range");
    expect(priceLabel(940, iv, -0.05)).toBe("below_range");
    expect(priceLabel(947, iv, -0.05)).toBe("within_range");
  });
});

describe("reliability", () => {
  it("high / medium / low / insufficient thresholds", () => {
    expect(reliability({ nEff: 6, width: 0.25, areaSample: 50 })).toBe("high");
    expect(reliability({ nEff: 6, width: 0.26, areaSample: 50 })).toBe("medium");
    expect(reliability({ nEff: 5.9, width: 0.2, areaSample: 50 })).toBe("medium");
    expect(reliability({ nEff: 3, width: 0.4, areaSample: 50 })).toBe("medium");
    expect(reliability({ nEff: 3, width: 0.41, areaSample: 50 })).toBe("low");
    expect(reliability({ nEff: 2.9, width: 0.1, areaSample: 10 })).toBe("low");
    expect(reliability({ nEff: 2.9, width: 0.1, areaSample: 9 })).toBe("insufficient");
  });
});

describe("normal CDF", () => {
  it("matches known values", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 7);
    expect(normalCdf(1)).toBeCloseTo(0.841345, 5);
    expect(normalCdf(-1)).toBeCloseTo(0.158655, 5);
    expect(normalCdf(1.2816)).toBeCloseTo(0.9, 4);
  });
});
