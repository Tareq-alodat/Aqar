import { describe, expect, it } from "vitest";
import {
  SCENARIOS, annualise, applyScenario, breakEvenOccupancy, capRate, cashOnCash, cholesky, correlatedDraws, debtService, dscr, equity, exitProceeds, grossYield, irrMonthly, loanBalance, ltv,
  mirrMonthly, monthlyPayment, noi, npv, paybackLevered, paybackUnlevered, signChanges, summariseIrr, totalCost, yieldOnCost, type Deal,
} from "./financial";

// price 100,000; no extra costs; loan 50,000 at 6 % over 30 years; rent 500/month; no vacancy; OpEx 600.
const deal: Deal = { price: 100_000, acquisitionCosts: 0, renovation: 0, loan: 50_000, annualRate: 0.06, years: 30, monthlyRent: 500, vacancy: 0, opex: 600, mgmt: 0, tax: 0 };

describe("loan", () => {
  it("PMT matches the known amortisation figure", () => {
    // 100,000 at 6 % / 30 y = 599.55 a month (standard table); 50,000 → 299.78.
    expect(monthlyPayment(100_000, 0.06, 30)).toBeCloseTo(599.55, 2);
    expect(monthlyPayment(50_000, 0.06, 30)).toBeCloseTo(299.78, 2);
    expect(monthlyPayment(12_000, 0, 1)).toBe(1000); // zero rate: L/n
  });
  it("the balance falls to 0 at the end", () => {
    expect(loanBalance(50_000, 0.06, 30, 0)).toBeCloseTo(50_000, 6);
    expect(loanBalance(50_000, 0.06, 30, 360)).toBeCloseTo(0, 4);
  });
});

describe("indicators", () => {
  it("NOI, yields, DSCR, cash-on-cash and break-even", () => {
    // NOI = 12·500·1 − 600 = 5,400. DS = 12·299.7753 = 3,597.30. NOI − DS = 1,802.70.
    expect(noi(deal)).toBe(5400);
    expect(debtService(deal)).toBeCloseTo(3597.3, 1);
    expect(grossYield(deal)).toBeCloseTo(0.06, 12); // 6,000 / 100,000
    expect(capRate(deal)).toBeCloseTo(0.054, 12); // 5,400 / 100,000
    expect(dscr(deal)).toBeCloseTo(1.5011, 3); // 5,400 / 3,597.3
    expect(cashOnCash(deal)).toBeCloseTo(0.036054, 4); // 1,802.7 / 50,000
    expect(breakEvenOccupancy(deal)).toBeCloseTo(0.69955, 4); // (600 + 3,597.3) / 6,000
    // management at 10 % of the rent collected: (600 + 3,597.3) / (6,000 · 0.9) = 0.77728; NOI = 6,000 · 0.9 − 600 = 4,800.
    expect(breakEvenOccupancy({ ...deal, mgmtRate: 0.1 })).toBeCloseTo(0.77728, 4);
    expect(noi({ ...deal, mgmtRate: 0.1 })).toBeCloseTo(4800, 9);
    expect(ltv(deal)).toBe(0.5);
  });
  it("cap rate uses the price; yield on cost uses the total cost", () => {
    const d = { ...deal, acquisitionCosts: 10_000, renovation: 10_000 };
    expect(totalCost(d)).toBe(120_000);
    expect(capRate(d)).toBeCloseTo(0.054, 12); // 5,400 / 100,000 (price)
    expect(yieldOnCost(d)).toBeCloseTo(0.045, 12); // 5,400 / 120,000 (TC)
  });
  it("leveraged payback uses equity, unlevered uses total cost", () => {
    // E = 100,000 − 50,000 = 50,000; E/(NOI − DS) = 50,000/1,802.7 = 27.74. Using TC would give 55.47 — wrong.
    expect(equity(deal)).toBe(50_000);
    expect(paybackLevered(deal)).toBeCloseTo(27.74, 1);
    expect(paybackUnlevered(deal)).toBeCloseTo(18.5185, 3); // 100,000 / 5,400
  });
  it("'no payback' when NOI ≤ debt service", () => {
    // loan 90,000 → DS = 12·539.6 = 6,475 > NOI 5,400.
    expect(paybackLevered({ ...deal, loan: 90_000 })).toBeNull();
  });
  it("exit proceeds net of costs and loan balance", () => {
    // 100,000·1.02³ = 106,120.8; ·(1 − 0.03) = 102,937.18; − 40,000 = 62,937.18.
    expect(exitProceeds(100_000, 0.02, 3, 0.03, 40_000)).toBeCloseTo(62937.18, 2);
    expect(exitProceeds(100_000, 0, 5, 0, 0)).toBe(100_000); // base case g = 0
  });
});

describe("IRR", () => {
  it("bisection finds the monthly rate of a known flow", () => {
    // −100, 0, +121: 121/(1+r)² = 100 → r = 0.10.
    expect(npv([-100, 0, 121], 0.1)).toBeCloseTo(0, 12);
    expect(irrMonthly([-100, 0, 121])).toBeCloseTo(0.1, 9);
    // annual = 1.1^12 − 1 = 2.138428.
    expect(annualise(0.1)).toBeCloseTo(2.138428, 6);
  });
  it("handles a negative IRR and a flow with no solution", () => {
    // −100, +50, +40 → total back 90 < 100 → r < 0. NPV(r) = 0 solved numerically: check it is a root.
    const r = irrMonthly([-100, 50, 40])!;
    expect(r).toBeLessThan(0);
    expect(npv([-100, 50, 40], r)).toBeCloseTo(0, 8);
    expect(irrMonthly([100, 50, 40])).toBeNull(); // no sign change
  });
  it("a 20-year negative-carry levered deal: brackets near 0, not at the upper bound (regression)", () => {
    // −50,000 equity, −100 a month for 239 months, then −100 + 120,000 exit in month 240.
    // At r = −0.99 the old code divided by 0.01^m (underflow → NaN) and returned ≈ 1.0/month. The root is ≈ 0.00235/month
    // (checked by a sign scan of NPV in steps of 1e-6: the sign changes between 0.002348 and 0.002350).
    const cf = [-50_000, ...Array<number>(239).fill(-100), -100 + 120_000];
    const r = irrMonthly(cf)!;
    expect(r).toBeCloseTo(0.00235, 5);
    expect(Math.abs(npv(cf, r))).toBeLessThan(1e-4);
  });
  it("a non-finite NPV is 'no bracket', never a walk to the bound", () => {
    expect(irrMonthly([-1, Number.POSITIVE_INFINITY])).toBeNull();
    // a flow whose only root is below the −0.5 floor: −100 then +1 → r = −0.99, outside the searched range.
    expect(irrMonthly([-100, 1])).toBeNull();
  });
  it("counts sign changes and falls back to MIRR", () => {
    expect(signChanges([-100, 50, 80])).toBe(1);
    expect(signChanges([-100, 200, -50, 80])).toBe(3);
    // MIRR of −100, 0, +121 equals 0.10 whatever the rates: FV(+) = 121, PV(−) = 100, (1.21)^(1/2) − 1.
    expect(mirrMonthly([-100, 0, 121], 0.02, 0.03)).toBeCloseTo(0.1, 12);
  });
});

describe("scenarios", () => {
  it("conservative / base / optimistic apply the stated shifts", () => {
    const c = applyScenario(deal, SCENARIOS.conservative);
    expect(c.deal.monthlyRent).toBeCloseTo(450, 12); // −10 %
    expect(c.deal.vacancy).toBeCloseTo(0.05, 12); // +5 pts
    expect(c.deal.annualRate).toBeCloseTo(0.08, 12); // +2 pts
    expect(c.exitFactor).toBeCloseTo(0.9, 12);
    expect(applyScenario(deal, SCENARIOS.base).deal).toEqual(deal);
    const o = applyScenario(deal, SCENARIOS.optimistic);
    expect(o.deal.monthlyRent).toBeCloseTo(540, 12); // +8 %
    expect(o.deal.vacancy).toBe(0); // 0 − 2 pts floors at 0
  });
});

describe("Monte Carlo helpers (gated)", () => {
  it("Cholesky factor of [[4,2],[2,3]] is [[2,0],[1,√2]]", () => {
    const l = cholesky([[4, 2], [2, 3]]);
    expect(l[0]).toEqual([2, 0]);
    expect(l[1]![0]).toBeCloseTo(1, 12);
    expect(l[1]![1]).toBeCloseTo(Math.SQRT2, 12);
    expect(() => cholesky([[1, 2], [2, 1]])).toThrow();
  });
  it("seeded correlated draws are reproducible and reproduce the correlation", () => {
    const a = correlatedDraws([[1, 0.8], [0.8, 1]], 1000, 7);
    expect(correlatedDraws([[1, 0.8], [0.8, 1]], 1000, 7)).toEqual(a);
    const m = (i: number) => a.reduce((s, r) => s + r[i]!, 0) / a.length;
    const [m0, m1] = [m(0), m(1)];
    const cov = a.reduce((s, r) => s + (r[0]! - m0) * (r[1]! - m1), 0) / a.length;
    const v0 = a.reduce((s, r) => s + (r[0]! - m0) ** 2, 0) / a.length;
    const v1 = a.reduce((s, r) => s + (r[1]! - m1) ** 2, 0) / a.length;
    expect(cov / Math.sqrt(v0 * v1)).toBeGreaterThan(0.75);
    expect(cov / Math.sqrt(v0 * v1)).toBeLessThan(0.85);
  });
  it("P(IRR ≥ target) and P10/P50/P90", () => {
    // 1 … 11: P10 index (11−1)·0.1 = 1 → 2; P50 → 6; P90 → 10; ≥ 6 → 6 of 11.
    const s = summariseIrr([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 6);
    expect(s).toMatchObject({ p10: 2, p50: 6, p90: 10 });
    expect(s.pTarget).toBeCloseTo(6 / 11, 12);
  });
});
