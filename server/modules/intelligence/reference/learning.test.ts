import { describe, expect, it } from "vitest";
import { bprUpdate, confidence, effectiveWeights, evidence, floorAndNormalise, gradientScale, learningRate, margin, positionWeight, signalStrength, trust } from "./learning";
import { CRITERIA, PURPOSE_PRIORS, type Weights } from "./matchScore";

const uniform: Weights = { price: 0.2, location: 0.2, area: 0.2, amenities: 0.2, specs: 0.2 };
const v = (price: number, location: number, area: number, amenities: number, specs: number) => ({ price, location, area, amenities, specs });

describe("signal strength", () => {
  it("passive signals count half in the investment purpose only", () => {
    expect(signalStrength("save", "family_home")).toBe(3);
    expect(signalStrength("card_open", "family_home")).toBe(1);
    expect(signalStrength("card_open", "investment")).toBe(0.5);
    expect(signalStrength("save", "investment")).toBe(3); // active signal: unchanged
  });
  it("c = ln(1+s)/ln(11)", () => {
    expect(confidence(0)).toBe(0);
    expect(confidence(10)).toBeCloseTo(1, 12);
    // ln 2 / ln 11 = 0.693147 / 2.397895 = 0.289065
    expect(confidence(1)).toBeCloseTo(0.289065, 6);
  });
  it("ψ = min(5, log2(pos+1))", () => {
    expect(positionWeight(1)).toBe(1);
    expect(positionWeight(3)).toBe(2);
    expect(positionWeight(31)).toBe(5);
    expect(positionWeight(1000)).toBe(5);
  });
});

describe("BPR update", () => {
  it("moves weight toward the criteria where p+ beats p− when the current order is a coin flip", () => {
    // equal weights, v+ − v− = (+0.5, −0.5, 0, 0, 0) → Δ = 0.2·(0.5 − 0.5) = 0 → g = c·ψ·(1 − σ(0)) = 1·2·0.5 = 1.
    // η·g = 0.05. w̃ = price 0.2 + 0.05·0.5 = 0.225; location 0.2 − 0.025 = 0.175; others 0.2; Σ = 1.
    // w = 0.02 + 0.90·w̃: price 0.2225, location 0.1775, others 0.20.
    const out = bprUpdate({ w: uniform, vPlus: v(1, 0, 0.5, 0.5, 0.5), vMinus: v(0.5, 0.5, 0.5, 0.5, 0.5), c: 1, psi: 2, eta: 0.05 });
    expect(margin(uniform, v(1, 0, 0.5, 0.5, 0.5), v(0.5, 0.5, 0.5, 0.5, 0.5))).toBeCloseTo(0, 12);
    expect(out.price).toBeCloseTo(0.2225, 12);
    expect(out.location).toBeCloseTo(0.1775, 12);
    expect(out.area).toBeCloseTo(0.2, 12);
  });
  it("changes (almost) nothing when Δ is large and positive: the order was already right", () => {
    // v+ = 1, v− = 0 everywhere → Δ = Σw = 1 → g = c·ψ·(1 − σ(10)) = 1·5·4.54e-5 = 2.27e-4; η·g ≈ 1.1e-5.
    const w = PURPOSE_PRIORS.family_home;
    const out = bprUpdate({ w, vPlus: v(1, 1, 1, 1, 1), vMinus: v(0, 0, 0, 0, 0), c: 1, psi: 5, eta: 0.05 });
    expect(gradientScale(1, 5, 1)).toBeLessThan(3e-4);
    const baseline = floorAndNormalise(w); // the update with g = 0
    for (const k of CRITERIA) expect(Math.abs(out[k] - baseline[k])).toBeLessThan(5e-5);
  });
  it("keeps every weight ≥ 0.02 and the sum at 1, even for an extreme step", () => {
    const out = bprUpdate({ w: PURPOSE_PRIORS.investment, vPlus: v(1, 0, 0, 0, 0), vMinus: v(0, 1, 1, 1, 1), c: 1, psi: 5, eta: 50 });
    expect(CRITERIA.reduce((a, k) => a + out[k], 0)).toBeCloseTo(1, 12);
    for (const k of CRITERIA) expect(out[k]).toBeGreaterThanOrEqual(0.02 - 1e-12);
  });
  it("floorAndNormalise: negatives clip to 0 (→ floor 0.02); all non-positive → uniform", () => {
    // raw (−1, 1, 1, 1, 1) → max(0, ·) = (0, 1, 1, 1, 1), Σ = 4 → price 0.02, others 0.02 + 0.9/4 = 0.245.
    const a = floorAndNormalise({ price: -1, location: 1, area: 1, amenities: 1, specs: 1 });
    expect(a.price).toBeCloseTo(0.02, 12);
    expect(a.location).toBeCloseTo(0.245, 12);
    const b = floorAndNormalise({ price: -1, location: -1, area: -1, amenities: -1, specs: -1 });
    for (const k of CRITERIA) expect(b[k]).toBeCloseTo(0.2, 12);
  });
});

describe("evidence and blending", () => {
  it("N decays with a 30-day time constant", () => {
    // 3·e^0 + 3·e^−1 = 3 + 1.103638 = 4.103638
    expect(evidence([{ s: 3, ageDays: 0 }, { s: 3, ageDays: 30 }])).toBeCloseTo(4.103638, 6);
  });
  it("η = 0.05/(1+0.02N) and τ = N/(N+15)", () => {
    expect(learningRate(0)).toBe(0.05);
    expect(learningRate(50)).toBeCloseTo(0.025, 12); // 0.05/(1+1)
    expect(trust(15)).toBe(0.5);
    expect(trust(0)).toBe(0);
  });
  it("w_eff mixes prior and learned; an explicit weight is used as is", () => {
    const prior = { ...uniform, price: 0.28 };
    const learned = { ...uniform, price: 0.2 };
    // N = 15 → τ = 0.5 → 0.5·0.28 + 0.5·0.2 = 0.24.
    expect(effectiveWeights({ prior, learned, N: 15 }).price).toBeCloseTo(0.24, 12);
    expect(effectiveWeights({ prior, learned, N: 15, explicit: { price: 0.4 } }).price).toBe(0.4);
    // no evidence: the prior.
    expect(effectiveWeights({ prior, learned, N: 0 }).price).toBeCloseTo(0.28, 12);
  });
});
