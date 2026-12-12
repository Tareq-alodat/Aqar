import { describe, expect, it } from "vitest";
import { closeProbability, competitiveness, demand, demandRatio, gateRanges, hazard, marketIndex, needsPriceCut, negotiationRange, optimalPrice } from "./market";

describe("market index and demand", () => {
  it("I = 100·exp(γ − γ_base)", () => {
    expect(marketIndex(0.3, 0.3)).toBe(100);
    expect(marketIndex(0.05, 0)).toBeCloseTo(105.1271, 4);
  });
  it("each user counts once, by the strongest recent event; hidden under 10 distinct users", () => {
    // user a: max(3·e^0, 8·e^−1 = 2.943) = 3; user b: 4·e^−1 = 1.471518 → D = 4.471518.
    const d = demand([{ userId: "a", weight: 3, ageDays: 0 }, { userId: "a", weight: 8, ageDays: 30 }, { userId: "b", weight: 4, ageDays: 30 }]);
    expect(d.D).toBeCloseTo(4.471518, 6);
    expect(d.users).toBe(2);
    expect(d.shown).toBe(false);
    expect(demand(Array.from({ length: 10 }, (_, i) => ({ userId: `u${i}`, weight: 1, ageDays: 0 }))).shown).toBe(true);
    expect(demandRatio(6, 2)).toBe(2); // 6/(2+1)
  });
  it("competitiveness = 100·(1 − F̂(ln(P/V)))", () => {
    const peers = [-0.1, 0, 0.05, 0.1];
    expect(competitiveness(0.05, peers)).toBe(25); // 3 of 4 are ≤ 0.05
    expect(competitiveness(-0.2, peers)).toBe(100);
    expect(competitiveness(0.2, peers)).toBe(0);
    expect(competitiveness(0.2, [])).toBeNull(); // no competitor: not shown (was an undocumented 50)
  });
});

describe("price–time curve", () => {
  const p = { alpha: [0], b1: -1, b2: 0, b3: 0 };
  it("weekly hazard is a logistic of price ratio, demand ratio and listing quality", () => {
    expect(hazard(0, p, 100, 100, 1, 0)).toBe(0.5); // σ(0)
    expect(hazard(0, p, Math.E * 100, 100, 1, 0)).toBeCloseTo(0.268941, 6); // σ(−1)
  });
  it("F_T = 1 − Π(1 − h_t), and conditional on surviving to t0", () => {
    const h = () => 0.5;
    expect(closeProbability(3, h)).toBeCloseTo(0.875, 12); // 1 − 0.5³
    expect(closeProbability(3, h, 1)).toBeCloseTo(0.75, 12); // 1 − 0.5²
  });
  it("p* maximises p·e^ĝ·F(p) subject to F ≥ φ", () => {
    const F = (x: number) => ({ 90: 0.95, 100: 0.9, 110: 0.6 })[x as 90 | 100 | 110]!;
    // values (ĝ = 0): 90·0.95 = 85.5, 100·0.9 = 90, 110·0.6 = 66 → 100.
    expect(optimalPrice({ candidates: [90, 100, 110], F, gap: 0, phi: 0.5 })).toBe(100);
    expect(optimalPrice({ candidates: [90, 100, 110], F, gap: 0, phi: 0.92 })).toBe(90); // only 90 reaches 0.92
    expect(optimalPrice({ candidates: [90, 100, 110], F, gap: 0, phi: 0.99 })).toBeNull();
  });
  it("advises a price cut when the conditional probability drops below φ", () => {
    const h = () => 0.1;
    // from t0 = 0: 1 − 0.9⁴ = 0.3439 ≥ 0.3; from t0 = 2: 1 − 0.9² = 0.19 < 0.3.
    expect(needsPriceCut(4, h, 0, 0.3)).toBe(false);
    expect(needsPriceCut(4, h, 2, 0.3)).toBe(true);
  });
  it("before the data gate: three ranges only", () => {
    const r = gateRanges(1_000_000, 0.2, 0); // ĝ = 0: centred on V itself
    expect(r.quick[0]).toBeCloseTo(818730.75, 1);
    expect(r.quick[1]).toBe(1_000_000);
    expect(r.balanced[0]).toBeCloseTo(904837.42, 1); // e^−0.1
    expect(r.balanced[1]).toBeCloseTo(1105170.92, 1); // e^0.1
    expect(r.patient[0]).toBe(1_000_000);
    expect(r.patient[1]).toBeCloseTo(1221402.76, 1);
  });
  it("the three ranges are ASKING prices: centred on V·e^−ĝ (regression: not on the closed-price V)", () => {
    // ĝ = −0.05 → V_a = 1,000,000·e^0.05 = 1,051,271.10; quick [V_a·e^−0.2, V_a] = [860,707.98, 1,051,271.10].
    const r = gateRanges(1_000_000, 0.2, -0.05);
    expect(r.quick[1]).toBeCloseTo(1051271.1, 1);
    expect(r.quick[0]).toBeCloseTo(860707.98, 1);
    expect(r.patient[0]).toBeCloseTo(1051271.1, 1);
  });
  it("negotiation range needs ≥ 20 deals", () => {
    expect(negotiationRange(Array.from({ length: 19 }, (_, i) => i + 1))).toBeNull();
    // 1 … 20: P25 at index 19·0.25 = 4.75 → 5 + 0.75 = 5.75; P75 at 14.25 → 15 + 0.25 = 15.25.
    expect(negotiationRange(Array.from({ length: 20 }, (_, i) => i + 1))).toEqual([5.75, 15.25]);
  });
});
