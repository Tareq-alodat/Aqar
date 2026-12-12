import { describe, expect, it } from "vitest";
import { momentumScore, opportunityMissing, opportunityScore, overallRisk, sellThrough, vacancyRate, valueScore, yieldScore } from "./opportunity";

describe("opportunity components", () => {
  it("v_value = Φ((ln V − ĝ − ln P)/σ_eff): the asking price against the asking equivalent of V", () => {
    expect(valueScore(1000, 1000, 0.2, 0)).toBeCloseTo(0.5, 7);
    // σ_eff = q_eff/1.2816; ln(V/P) = σ_eff → z = 1 → Φ(1) = 0.841345.
    const qEff = 0.2;
    const sigma = qEff / 1.2816;
    expect(valueScore(1000 * Math.exp(sigma), 1000, qEff, 0)).toBeCloseTo(0.841345, 5);
    // ĝ = −0.05: an asking price exactly at V·e^0.05 is "fair" (0.5), not below value.
    expect(valueScore(1000, 1000 * Math.exp(0.05), qEff, -0.05)).toBeCloseTo(0.5, 7);
  });
  it("v_yield = σ((Y_net − Y_ref)/0.01)", () => {
    expect(yieldScore(0.06, 0.06)).toBe(0.5);
    // +1 point → σ(1) = 0.731059.
    expect(yieldScore(0.07, 0.06)).toBeCloseTo(0.731059, 6);
  });
  it("v_mom = clamp((ĝ12 + 0.05)/0.15, 0, 1)", () => {
    expect(momentumScore(-0.05)).toBe(0);
    expect(momentumScore(-0.2)).toBe(0);
    expect(momentumScore(0.025)).toBeCloseTo(0.5, 12); // 0.075/0.15
    expect(momentumScore(0.1)).toBe(1);
  });
});

describe("OpportunityScore", () => {
  const ok = { reliability: "high" as const, openRiskFlags: 0 };
  it("100·(0.40 v_value + 0.40 v_yield + 0.20 v_mom); a missing part scores 0.5, never renormalised (SPEC §40.2)", () => {
    // 100·(0.4·0.8 + 0.4·0.6 + 0.2·1) = 100·(0.32 + 0.24 + 0.2) = 76.
    expect(opportunityScore({ value: 0.8, yield: 0.6, momentum: 1, ...ok })).toBeCloseTo(76, 10);
    // momentum missing → 0.5: 100·(0.32 + 0.24 + 0.2·0.5) = 66 (the renormalised 70 is gone).
    expect(opportunityScore({ value: 0.8, yield: 0.6, momentum: null, ...ok })).toBeCloseTo(66, 10);
    expect(opportunityMissing({ value: 0.8, yield: 0.6, momentum: null })).toEqual(["momentum"]);
  });
  it("is NULL when reliability is below medium or a risk flag is open", () => {
    expect(opportunityScore({ value: 0.8, yield: 0.6, momentum: 1, reliability: "low", openRiskFlags: 0 })).toBeNull();
    expect(opportunityScore({ value: 0.8, yield: 0.6, momentum: 1, reliability: "insufficient", openRiskFlags: 0 })).toBeNull();
    expect(opportunityScore({ value: 0.8, yield: 0.6, momentum: 1, reliability: "medium", openRiskFlags: 1 })).toBeNull();
    expect(opportunityScore({ value: null, yield: null, momentum: null, ...ok })).toBeNull();
  });
});

describe("risk", () => {
  const low = { market: "low", liquidity: "low", vacancy: "low", valuation_uncertainty: "low", financing: "low", data_reliability: "low" } as const;
  it("overall = the worst band, never an average", () => {
    expect(overallRisk(low)).toEqual({ overall: "low", incomplete: false });
    expect(overallRisk({ ...low, liquidity: "high" })).toEqual({ overall: "high", incomplete: false });
    expect(overallRisk({ ...low, vacancy: "medium", market: "medium" }).overall).toBe("medium");
  });
  it("unknown indicators make the result incomplete; all unknown is unknown", () => {
    expect(overallRisk({ ...low, financing: "unknown" })).toEqual({ overall: "low", incomplete: true });
    const all = Object.fromEntries(Object.keys(low).map((k) => [k, "unknown"])) as Record<keyof typeof low, "unknown">;
    expect(overallRisk(all)).toEqual({ overall: "unknown", incomplete: true });
  });
  it("vacancy = DTL/(DTL+365); sell-through = closed/(closed+expired+withdrawn)", () => {
    expect(vacancyRate(73)).toBeCloseTo(1 / 6, 12); // 73/438
    expect(sellThrough(6, 3, 1)).toBeCloseTo(0.6, 12);
    expect(sellThrough(0, 0, 0)).toBe(0);
  });
});
