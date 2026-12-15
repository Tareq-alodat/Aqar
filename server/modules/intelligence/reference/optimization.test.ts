import { describe, expect, it } from "vitest";
import { acceptProbability, bestTour, cvar, haversineM, mmrOrder, optimalOffer, portfolioBest, similarity, type Item } from "./optimization";
import { commuteCost, peakMinutes, roundToGrid200, topZones } from "./whereToLive";

const here = { lng: 35.9, lat: 31.95 };
const item = (id: string, match: number, price: number, at = here): Item => ({ id, match, price, ...at });

describe("MMR", () => {
  it("similarity: same place and price = 1; double the price loses the price part", () => {
    expect(similarity(item("a", 1, 100), item("b", 1, 100))).toBeCloseTo(1, 12);
    // same place (0.6) + price ratio 2 → |ln 2|/ln 2 = 1 → 0.4·0 = 0 → 0.6.
    expect(similarity(item("a", 1, 100), item("b", 1, 200))).toBeCloseTo(0.6, 12);
    // ratio √2 → 0.4·(1 − 0.5) = 0.2 → 0.8.
    expect(similarity(item("a", 1, 100), item("b", 1, 100 * Math.SQRT2))).toBeCloseTo(0.8, 12);
    expect(haversineM(here, here)).toBe(0);
  });
  it("re-orders only: a near-duplicate of the first pick is pushed down, nothing is removed", () => {
    const far = { lng: 36.9, lat: 32.9 };
    // first pick a (0.75·0.9 = 0.675). Then b: 0.75·0.89 − 0.25·1 = 0.4175; c: 0.75·0.70 − 0.25·0 = 0.525 → c before b.
    const out = mmrOrder([item("a", 90, 100_000), item("b", 89, 100_000), item("c", 70, 200_000, far)]);
    expect(out).toEqual(["a", "c", "b"]);
  });
});

describe("portfolio (CVaR)", () => {
  it("CVaR_α of losses", () => {
    // losses 1..10, α = 0.9: ζ = 9 (the ⌈9⌉-th), excess (10 − 9) = 1, /((0.1)·10) = 1 → 10.
    const l = Array.from({ length: 10 }, (_, i) => i + 1);
    expect(cvar(l, 0.9)).toBeCloseTo(10, 12);
    // α = 0.8: ζ = 8; excess 1 + 2 = 3; /(0.2·10 = 2) = 1.5 → 9.5.
    expect(cvar(l, 0.8)).toBeCloseTo(9.5, 12);
  });
  it("respects the budget, the 50 % area cap and prefers the smaller tail", () => {
    // budget 100 → area cap 50. c1 (X, 40, μ5, returns 4,4): CVaR(−4,−4) = −4 → 5 + 0.5·4 = 7.
    // c2 (Y, 40, μ3, returns 4,−12): losses −4,12 → CVaR 12 → 3 − 6 = −3. c3 (X, 20, μ100, returns 0,0) → 100.
    // c1 + c3 would be 107 but costs 60 > 50 in area X → excluded. c3 alone (100) is the best feasible.
    const best = portfolioBest(
      [
        { id: "c1", area: "X", cost: 40, mu: 5, returns: [4, 4] },
        { id: "c2", area: "Y", cost: 40, mu: 3, returns: [4, -12] },
        { id: "c3", area: "X", cost: 20, mu: 100, returns: [0, 0] },
      ],
      100,
      0.5
    );
    expect(best.chosen).toEqual(["c3"]);
    expect(best.objective).toBeCloseTo(100, 12);
  });
});

describe("offer optimizer", () => {
  const flat = { t0: 0, t1: 0, t2: 0, t3: 0, t4: 0 };
  it("P_acc is a logistic of the inputs", () => {
    expect(acceptProbability(900, 1000, 1000, 0, 0, flat)).toBe(0.5);
    // θ1 = 1, x/V = 1 → σ(1) = 0.731059.
    expect(acceptProbability(1000, 1000, 1000, 0, 0, { ...flat, t1: 1 })).toBeCloseTo(0.731059, 6);
  });
  it("with a flat acceptance curve, the best offer is the lowest allowed: r_c·P_ask", () => {
    // ask 1,000,000, r_c 0.85 → 850,000; U = min(900,000, 950,000) = 900,000 → 0.5·(900,000 − 850,000) = 25,000.
    const r = optimalOffer({ ask: 1_000_000, V: 1_000_000, dom: 30, cuts: 0, buyerMax: 900_000, intervalHigh: 950_000, minRatio: 0.85, theta: flat })!;
    expect(r.x).toBe(850_000);
    expect(r.expected).toBeCloseTo(25_000, 6);
  });
  it("is null when the buyer's limit is below the lowest allowed offer", () => {
    expect(optimalOffer({ ask: 1_000_000, V: 1_000_000, dom: 30, cuts: 0, buyerMax: 800_000, intervalHigh: 950_000, minRatio: 0.85, theta: flat })).toBeNull();
  });
});

describe("VRPTW (one tour)", () => {
  const tau: Record<string, number> = { "H>a": 10, "H>b": 30, "a>b": 10, "b>a": 10 };
  const travel = (i: string, j: string) => tau[`${i}>${j}`]!;
  const start = { time: 0, from: "H" };
  it("picks the order with the least travel", () => {
    // H→a→b: 10 + 10 = 20; H→b→a: 30 + 10 = 40.
    const r = bestTour([{ id: "a", earliest: 0, latest: 100 }, { id: "b", earliest: 0, latest: 100 }], travel, start, 480)!;
    expect(r.order).toEqual(["a", "b"]);
    expect(r.travel).toBe(20);
  });
  it("respects time windows and the horizon (25 min per visit)", () => {
    // b closes at minute 5 but is 30 minutes from the hub: infeasible.
    expect(bestTour([{ id: "a", earliest: 0, latest: 100 }, { id: "b", earliest: 0, latest: 5 }], travel, start, 480)).toBeNull();
    // a at 10 (ends 35), b at 45 (ends 70): needs a 70-minute horizon; 50 is too short.
    expect(bestTour([{ id: "a", earliest: 0, latest: 100 }, { id: "b", earliest: 0, latest: 100 }], travel, start, 50)).toBeNull();
    expect(bestTour([{ id: "a", earliest: 0, latest: 100 }, { id: "b", earliest: 0, latest: 100 }], travel, start, 70)).not.toBeNull();
  });
});

describe("where to live", () => {
  it("C(z) = (1−ρ)·weighted mean + ρ·max, ρ = 0.3", () => {
    // trips: work 5×20, school 5×10, family 1×40 → mean (100 + 50 + 40)/11 = 17.2727; max 40.
    // C = 0.7·17.2727 + 0.3·40 = 12.0909 + 12 = 24.0909.
    const trips = [{ weight: 5, peakMinutes: 20 }, { weight: 5, peakMinutes: 10 }, { weight: 1, peakMinutes: 40 }];
    expect(commuteCost(trips)).toBeCloseTo(24.0909, 4);
    expect(() => commuteCost([])).toThrow(/at least one anchor/); // was NaN / −Infinity
    expect(peakMinutes(10)).toBeCloseTo(13, 12); // × 1.3
  });
  it("needs ≥ 3 eligible listings, honours the travel limit and returns the best 5", () => {
    const z = (id: string, n: number, m: number) => ({ id, eligibleInBudget: n, trips: [{ weight: 1, peakMinutes: m }] }); // single trip: C = m
    const zones = [z("z1", 2, 5), z("z2", 3, 30), z("z3", 9, 10), z("z4", 4, 20), z("z5", 3, 25), z("z6", 5, 15), z("z7", 8, 40), z("z8", 3, 12)];
    expect(topZones(zones).map((x) => x.id)).toEqual(["z3", "z8", "z6", "z4", "z5"]); // z1 has 2 listings; z2 and z7 rank 6th and 7th
    expect(topZones(zones, 20).map((x) => x.id)).toEqual(["z3", "z8", "z6", "z4"]);
  });
  it("anchors are rounded to a ~200 m grid before they are stored", () => {
    expect(Math.abs(roundToGrid200(31.95123) - 31.95123)).toBeLessThanOrEqual(0.0009 + 1e-12);
  });
});
