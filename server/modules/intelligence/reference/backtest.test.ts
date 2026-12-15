import { describe, expect, it } from "vitest";
import { bias, brier, coverage, coverageOk, logError, mayPromote, mdape, ndcgAtK, ppe } from "./backtest";

const pairs = [{ actual: 100, est: 90 }, { actual: 100, est: 100 }, { actual: 100, est: 110 }, { actual: 100, est: 130 }];

describe("backtesting metrics (SPEC §40.12)", () => {
  it("MdAPE and PPE", () => {
    // |err|/actual: 0.10, 0, 0.10, 0.30 → sorted 0, 0.1, 0.1, 0.3 → median 0.1.
    expect(mdape(pairs)).toBeCloseTo(0.1, 12);
    expect(ppe(pairs, 0.1)).toBe(0.75); // 3 of 4 within 10 %
    expect(ppe(pairs, 0.05)).toBe(0.25);
    expect(ppe(pairs, 0.2)).toBe(0.75);
  });
  it("bias = median of ln(P_actual/V̂)", () => {
    // ln(100/90) = 0.105361, 0, ln(100/110) = −0.095310, ln(100/130) = −0.262364 → sorted: −0.262364, −0.095310, 0, 0.105361 → (−0.095310 + 0)/2.
    expect(logError(100, 90)).toBeCloseTo(0.105361, 6);
    expect(bias(pairs)).toBeCloseTo(-0.047655, 6);
  });
  it("80 % interval coverage, target 0.80 ± 0.03", () => {
    const rows = [...Array(8).fill({ actual: 100, low: 90, high: 110 }), ...Array(2).fill({ actual: 200, low: 90, high: 110 })];
    expect(coverage(rows)).toBe(0.8);
    expect(coverageOk(0.8)).toBe(true);
    expect(coverageOk(0.83)).toBe(true);
    expect(coverageOk(0.84)).toBe(false);
    expect(coverageOk(0.76)).toBe(false);
  });
  it("Brier score", () => {
    // ((0.8 − 1)² + (0.3 − 0)²)/2 = (0.04 + 0.09)/2 = 0.065.
    expect(brier([{ p: 0.8, outcome: 1 }, { p: 0.3, outcome: 0 }])).toBeCloseTo(0.065, 12);
  });
  it("NDCG@k", () => {
    // ranked relevance 1,0,1: DCG = 1/log2(2) + 0 + 1/log2(4) = 1 + 0.5 = 1.5. ideal 1,1,0: 1 + 1/log2(3) = 1.630930. 1.5/1.630930 = 0.919721.
    expect(ndcgAtK([1, 0, 1])).toBeCloseTo(0.919721, 5);
    expect(ndcgAtK([1, 1, 0])).toBeCloseTo(1, 12);
    expect(ndcgAtK([0, 0])).toBe(0);
  });
  it("promotion needs a better held-out score, no governorate worse than the margin, and 80 % coverage within ± 0.03", () => {
    const g = (candidate: number, current: number) => ({ candidate, current });
    expect(mayPromote({ candidate: 0.1, current: 0.12, perGovernorate: [g(0.1, 0.12), g(0.14, 0.13)], margin: 0.02, candidateCoverage: 0.81 })).toBe(true);
    expect(mayPromote({ candidate: 0.1, current: 0.12, perGovernorate: [g(0.16, 0.13)], margin: 0.02, candidateCoverage: 0.81 })).toBe(false);
    expect(mayPromote({ candidate: 0.13, current: 0.12, perGovernorate: [], margin: 0.02, candidateCoverage: 0.81 })).toBe(false);
    // better MdAPE but a broken interval (coverage 0.70): not promoted.
    expect(mayPromote({ candidate: 0.1, current: 0.12, perGovernorate: [], margin: 0.02, candidateCoverage: 0.7 })).toBe(false);
  });
});
