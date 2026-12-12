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
  it("positions are 1-based: the first card is 1 (ψ = 1), 0 or a fraction is refused", () => {
    expect(positionWeight(1)).toBe(1);
    expect(() => positionWeight(0)).toThrow(/1-based/);
    expect(() => positionWeight(1.5)).toThrow(/1-based/);
  });
});

describe("BPR update", () => {
  it("moves weight toward the criteria where p+ beats p− when the current order is a coin flip", () => {
    // equal weights, v+ − v− = (+0.5, −0.5, 0, 0, 0) → Δ = 0.2·(0.5 − 0.5) = 0 → g = c·ψ·(1 − σ(0)) = 1·2·0.5 = 1.
    // η·g = 0.05. Raw state w̃ = price 0.2 + 0.05·0.5 = 0.225; location 0.2 − 0.025 = 0.175; others 0.2; Σ = 1.
    // The projection is the identity on an allowed vector (each ≥ 0.02, Σ = 1), so the used weights are the same.
    const raw = bprUpdate({ raw: uniform, vPlus: v(1, 0, 0.5, 0.5, 0.5), vMinus: v(0.5, 0.5, 0.5, 0.5, 0.5), c: 1, psi: 2, eta: 0.05 });
    expect(margin(uniform, v(1, 0, 0.5, 0.5, 0.5), v(0.5, 0.5, 0.5, 0.5, 0.5))).toBeCloseTo(0, 12);
    expect(raw.price).toBeCloseTo(0.225, 12);
    expect(raw.location).toBeCloseTo(0.175, 12);
    const used = floorAndNormalise(raw);
    expect(used.price).toBeCloseTo(0.225, 12);
    expect(used.location).toBeCloseTo(0.175, 12);
    expect(used.area).toBeCloseTo(0.2, 12);
  });
  it("changes (almost) nothing when Δ is large and positive: the order was already right", () => {
    // v+ = 1, v− = 0 everywhere → Δ = Σw = 1 → g = c·ψ·(1 − σ(10)) = 1·5·4.54e-5 = 2.27e-4; η·g ≈ 1.1e-5.
    // Compared with the prior itself now, not with a contracted baseline (formulas-v7.md §11.1 is fixed).
    const w = PURPOSE_PRIORS.family_home;
    const out = floorAndNormalise(bprUpdate({ raw: w, vPlus: v(1, 1, 1, 1, 1), vMinus: v(0, 0, 0, 0, 0), c: 1, psi: 5, eta: 0.05 }));
    expect(gradientScale(1, 5, 1)).toBeLessThan(3e-4);
    for (const k of CRITERIA) expect(Math.abs(out[k] - w[k])).toBeLessThan(5e-5);
  });
  it("the purpose priors survive 60 zero-gradient updates (regression for the contraction toward 0.2)", () => {
    for (const purpose of ["family_home", "investment", "residential_rent", "commercial"] as const) {
      const prior = PURPOSE_PRIORS[purpose];
      let raw: Weights = { ...prior };
      const same = v(0.7, 0.4, 0.9, 0.2, 0.5); // v+ = v− → no gradient
      for (let i = 0; i < 60; i++) raw = bprUpdate({ raw, vPlus: same, vMinus: same, c: 1, psi: 3, eta: 0.05 });
      // and the projection applied 60 times in a row is still the identity on an allowed vector
      let projected: Weights = { ...prior };
      for (let i = 0; i < 60; i++) projected = floorAndNormalise(projected);
      const eff = effectiveWeights({ prior, learnedRaw: raw, N: 1000 });
      for (const k of CRITERIA) {
        expect(Math.abs(floorAndNormalise(raw)[k] - prior[k])).toBeLessThan(1e-12);
        expect(Math.abs(projected[k] - prior[k])).toBeLessThan(1e-12);
        expect(Math.abs(eff[k] - prior[k])).toBeLessThan(1e-12);
      }
    }
  });
  it("keeps every used weight ≥ 0.02 and the sum at 1, even for an extreme step (the raw state may leave the range)", () => {
    const raw = bprUpdate({ raw: PURPOSE_PRIORS.investment, vPlus: v(1, 0, 0, 0, 0), vMinus: v(0, 1, 1, 1, 1), c: 1, psi: 5, eta: 50 });
    expect(Math.min(...CRITERIA.map((k) => raw[k]))).toBeLessThan(0); // unconstrained state
    const out = floorAndNormalise(raw);
    expect(CRITERIA.reduce((a, k) => a + out[k], 0)).toBeCloseTo(1, 12);
    for (const k of CRITERIA) expect(out[k]).toBeGreaterThanOrEqual(0.02 - 1e-12);
  });
  it("floorAndNormalise: weights at or below the floor go to 0.02; all at or below → uniform", () => {
    // raw (−1, 1, 1, 1, 1) → max(0, w − 0.02) = (0, 0.98, 0.98, 0.98, 0.98), Σ = 3.92 → price 0.02, others 0.02 + 0.9/4 = 0.245.
    const a = floorAndNormalise({ price: -1, location: 1, area: 1, amenities: 1, specs: 1 });
    expect(a.price).toBeCloseTo(0.02, 12);
    expect(a.location).toBeCloseTo(0.245, 12);
    const b = floorAndNormalise({ price: -1, location: -1, area: -1, amenities: -1, specs: -1 });
    for (const k of CRITERIA) expect(b[k]).toBeCloseTo(0.2, 12);
    // a vector that does not sum to 1 is rescaled above the floor: (0.04, 0.12, 0.22, 0.22, 0.42) − 0.02 = (0.02, 0.1, 0.2, 0.2, 0.4), Σ = 0.92
    // → price 0.02 + 0.9·0.02/0.92 = 0.039565.
    expect(floorAndNormalise({ price: 0.04, location: 0.12, area: 0.22, amenities: 0.22, specs: 0.42 }).price).toBeCloseTo(0.039565, 6);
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
    expect(effectiveWeights({ prior, learnedRaw: learned, N: 15 }).price).toBeCloseTo(0.24, 12);
    expect(effectiveWeights({ prior, learnedRaw: learned, N: 15, explicit: { price: 0.4 } }).price).toBe(0.4);
    // no evidence: the prior.
    expect(effectiveWeights({ prior, learnedRaw: learned, N: 0 }).price).toBeCloseTo(0.28, 12);
  });
});
