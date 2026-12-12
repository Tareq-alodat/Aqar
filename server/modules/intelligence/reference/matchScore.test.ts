import { describe, expect, it } from "vitest";
import { MISSING_VALUE, PURPOSE_PRIORS, anchorMinutes, estimateMinutes, matchScore, vAmen, vArea, vLoc, vPrice, vSpecsBuilding, vSpecsLand, CRITERIA } from "./matchScore";

describe("v_price (SPEC §40.3)", () => {
  // Bt = 100 throughout.
  it("is continuous at 0.8·Bt and at Bt", () => {
    // At 0.8·Bt = 80: the middle branch gives 1; just below, 1 − 0.15·(80 − 79.999999)/80 ≈ 1 − 1.9e-9.
    expect(vPrice(80, 100, "family_home")).toBe(1);
    expect(vPrice(79.999999, 100, "family_home")).toBeCloseTo(1, 7);
    // At Bt = 100: middle branch 1; just above, 1 − ((1e-6)/(0.05·100))^1.5 ≈ 1 − 8.9e-11.
    expect(vPrice(100, 100, "family_home")).toBe(1);
    expect(vPrice(100.000001, 100, "family_home")).toBeCloseTo(1, 7);
  });
  it("cheap listings lose at most 15 %", () => {
    // P = 40: 1 − 0.15·(80 − 40)/80 = 1 − 0.075 = 0.925. P = 0: 1 − 0.15 = 0.85, the floor.
    expect(vPrice(40, 100, "family_home")).toBeCloseTo(0.925, 12);
    expect(vPrice(0, 100, "family_home")).toBeCloseTo(0.85, 12);
  });
  it("falls steeply over budget, to 0 at Bt·(1+δ)", () => {
    // family_home δ = 0.05: P = 102.5 → ((2.5)/(0.05·100))^1.5 = 0.5^1.5 = 0.353553 → 0.646447.
    expect(vPrice(102.5, 100, "family_home")).toBeCloseTo(0.646447, 6);
    // investment δ = 0.03: P = 101.5 → (1.5/3)^1.5 = 0.353553 → 0.646447.
    expect(vPrice(101.5, 100, "investment")).toBeCloseTo(0.646447, 6);
    // P = 105 → (5/5)^1.5 = 1 → 0; beyond stays 0.
    expect(vPrice(105, 100, "family_home")).toBeCloseTo(0, 12);
    expect(vPrice(130, 100, "family_home")).toBe(0);
  });
});

describe("v_loc", () => {
  it("combines area match, travel time and activity", () => {
    // π = 1, C = 25 → exp(−1) = 0.367879, a = 0.5: 0.45 + 0.35·0.367879 + 0.20·0.5 = 0.45 + 0.128758 + 0.1 = 0.678758.
    expect(vLoc({ area: "preferred", anchorMinutes: 25, activityShare: 0.5 })).toBeCloseTo(0.678758, 6);
    // adjacent area, no travel: 0.45·0.5 + 0.35·1 + 0 = 0.575.
    expect(vLoc({ area: "adjacent", anchorMinutes: 0, activityShare: 0 })).toBeCloseTo(0.575, 12);
  });
  it("without anchors drops the C term and divides by 0.65", () => {
    // π = 1, a = 0.5: (0.45 + 0.10)/0.65 = 0.846154.
    expect(vLoc({ area: "preferred", anchorMinutes: null, activityShare: 0.5 })).toBeCloseTo(0.846154, 6);
    // the best case is exactly 1.
    expect(vLoc({ area: "preferred", anchorMinutes: null, activityShare: 1 })).toBeCloseTo(1, 12);
  });
  it("weights anchors and estimates travel before routing exists", () => {
    // (5·10 + 5·20 + 1·40)/11 = 190/11 = 17.2727
    expect(anchorMinutes([{ weight: 5, minutes: 10 }, { weight: 5, minutes: 20 }, { weight: 1, minutes: 40 }])).toBeCloseTo(17.2727, 4);
    expect(anchorMinutes([])).toBeNull(); // no anchor: vLoc drops the C term (was NaN)
    expect(anchorMinutes([{ weight: 0, minutes: 10 }])).toBeNull();
    // 15 km straight line: 1.3·15 = 19.5 km at 30 km/h = 0.65 h = 39 min.
    expect(estimateMinutes(15)).toBeCloseTo(39, 10);
  });
});

describe("v_area", () => {
  it("hard bedroom filter: size only", () => {
    expect(vArea({ area: 90, target: 120 })).toBeCloseTo(0.75, 12);
    expect(vArea({ area: 200, target: 120 })).toBe(1);
  });
  it("soft bedroom preference: 0.70·size + 0.30·r", () => {
    // size = 90/120 = 0.75 → 0.7·0.75 = 0.525.
    expect(vArea({ area: 90, target: 120, bedrooms: { have: 3, required: 3 } })).toBeCloseTo(0.825, 12); // + 0.30
    expect(vArea({ area: 90, target: 120, bedrooms: { have: 2, required: 3 } })).toBeCloseTo(0.675, 12); // + 0.15
    expect(vArea({ area: 90, target: 120, bedrooms: { have: 1, required: 3 } })).toBeCloseTo(0.525, 12); // + 0
  });
});

describe("v_amen", () => {
  it("weights categories and decays with distance by their own τ", () => {
    // school at 700 m (τ 700): e^−1 = 0.367879; transit at 0 m: 1. Equal weights → 0.5·0.367879 + 0.5·1 = 0.683940.
    const r = vAmen([{ category: "school", weight: 1, distanceM: 700 }, { category: "transit", weight: 1, distanceM: 0 }], "well");
    expect(r.v).toBeCloseTo(0.68394, 5);
    expect(r.missing).toBe(false);
  });
  it("nothing within 2 km: 0 in a well-covered area, 0.5 'missing' where coverage is poor", () => {
    const req = [{ category: "school", weight: 1, distanceM: 700 }, { category: "park", weight: 1, distanceM: null }];
    // well: 0.5·0.367879 + 0.5·0 = 0.18394
    expect(vAmen(req, "well").v).toBeCloseTo(0.18394, 5);
    // poor: 0.5·0.367879 + 0.5·0.5 = 0.43394
    expect(() => vAmen([], "well")).toThrow(/drop the amenities criterion/); // no request: drop it, not NaN
    expect(() => vAmen([{ category: "school", weight: 0, distanceM: 100 }], "well")).toThrow(/drop the amenities criterion/);
    const poor = vAmen(req, "poor");
    expect(poor.v).toBeCloseTo(0.43394, 5);
    expect(poor.missing).toBe(true);
  });
});

describe("v_specs", () => {
  it("buildings: 0.50·exp(−age/25) + 0.30·f + 0.20·e_x", () => {
    // age 25 → 0.5·0.367879 = 0.18394; deluxe 0.8 → 0.24; extras 0.5 → 0.1; total 0.52394.
    expect(vSpecsBuilding({ ageYears: 25, finishing: "deluxe", extrasShare: 0.5 })).toBeCloseTo(0.52394, 5);
    // no extras requested: (0.18394 + 0.24)/0.80 = 0.529925.
    expect(vSpecsBuilding({ ageYears: 25, finishing: "deluxe", extrasShare: null })).toBeCloseTo(0.529925, 5);
    // new, super deluxe, all extras = 1.
    expect(vSpecsBuilding({ ageYears: 0, finishing: "super_deluxe", extrasShare: 1 })).toBeCloseTo(1, 12);
  });
  it("land: 0.60·z + 0.40·s", () => {
    // z = 1, s = 0.5 → 0.6 + 0.2 = 0.8.
    expect(vSpecsLand({ zoningInRequestedSet: true, servicesShare: 0.5 })).toBeCloseTo(0.8, 12);
    expect(vSpecsLand({ zoningInRequestedSet: false, servicesShare: 1 })).toBeCloseTo(0.4, 12);
  });
});

describe("MatchScore", () => {
  const w = PURPOSE_PRIORS.family_home; // .28 .26 .22 .13 .11
  it("purpose priors sum to 1", () => {
    for (const p of Object.values(PURPOSE_PRIORS)) expect(CRITERIA.reduce((a, k) => a + p[k], 0)).toBeCloseTo(1, 12);
  });
  it("is 100 for a perfect match", () => {
    expect(matchScore({ weights: w, requested: CRITERIA, values: { price: 1, location: 1, area: 1, amenities: 1, specs: 1 } }).score).toBeCloseTo(100, 10);
  });
  it("missing data counts as 0.5 with reason 'missing' — never dropped and renormalised", () => {
    // price missing, rest 1: 100·(0.28·0.5 + 0.72) = 100·0.86 = 86.
    const r = matchScore({ weights: w, requested: CRITERIA, values: { price: null, location: 1, area: 1, amenities: 1, specs: 1 } });
    expect(r.score).toBeCloseTo(86, 10);
    expect(r.contributions.find((c) => c.criterion === "price")).toMatchObject({ v: MISSING_VALUE, missing: true });
    // a criterion absent from `values` is missing too.
    expect(matchScore({ weights: w, requested: CRITERIA, values: { location: 1, area: 1, amenities: 1, specs: 1 } }).score).toBeCloseTo(86, 10);
  });
  it("drops only the criteria the user has no request for", () => {
    // price + location only: weights .28/.26 → normalised over .54. v = 1 and 0.5: (0.28 + 0.13)/0.54 = 0.759259 → 75.9259.
    const r = matchScore({ weights: w, requested: ["price", "location"], values: { price: 1, location: 0.5, area: 0 } });
    expect(r.score).toBeCloseTo(75.9259, 4);
    expect(r.contributions).toHaveLength(2);
  });
  it("names the top 3 reasons and the weaknesses ≥ 0.10", () => {
    // contributions w·v: price .28, location .26·.9 = .234, area .22·.8 = .176, amenities .13·.1 = .013, specs .11·.2 = .022.
    // weaknesses w·(1−v): price 0, location .026, area .044, amenities .13·.9 = .117 (≥ .10), specs .11·.8 = .088 (< .10).
    const r = matchScore({ weights: w, requested: CRITERIA, values: { price: 1, location: 0.9, area: 0.8, amenities: 0.1, specs: 0.2 } });
    expect(r.reasons).toEqual(["price", "location", "area"]);
    expect(r.weaknesses).toEqual(["amenities"]);
  });
});
