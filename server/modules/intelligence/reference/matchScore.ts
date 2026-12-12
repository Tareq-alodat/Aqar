// MatchScore (SPEC §40.3): five criteria, one weighted average, no quality/freshness/yield/lister/plan/commission term.
// Every constant below is the v7 *default of a per-country versioned setting* (`intelligence_params`), never a code constant in production.
import { clamp } from "./math";

export type Purpose = "family_home" | "investment" | "residential_rent" | "commercial";
export const CRITERIA = ["price", "location", "area", "amenities", "specs"] as const;
export type Criterion = (typeof CRITERIA)[number];
export type Weights = Record<Criterion, number>;

/** Purpose priors (price, location, area, amenities, specs). */
export const PURPOSE_PRIORS: Record<Purpose, Weights> = {
  family_home: { price: 0.28, location: 0.26, area: 0.22, amenities: 0.13, specs: 0.11 },
  investment: { price: 0.37, location: 0.3, area: 0.13, amenities: 0.08, specs: 0.12 },
  residential_rent: { price: 0.33, location: 0.27, area: 0.16, amenities: 0.13, specs: 0.11 },
  commercial: { price: 0.29, location: 0.33, area: 0.18, amenities: 0.08, specs: 0.12 },
};

/** δ per purpose: how far above the budget the price score falls to 0. */
export const PRICE_DELTA: Record<Purpose, number> = { family_home: 0.05, investment: 0.03, residential_rent: 0.05, commercial: 0.04 };

/** Value of a criterion that cannot be computed: 0.5, reason "missing" (never drop and renormalise). */
export const MISSING_VALUE = 0.5;

/** v_price. P and Bt in the same unit (rent: monthly). Continuous at 0.8·Bt (=1) and at Bt (=1). */
export function vPrice(P: number, Bt: number, purpose: Purpose): number {
  const lo = 0.8 * Bt;
  if (P < lo) return Math.max(0.85, 1 - (0.15 * (lo - P)) / lo);
  if (P <= Bt) return 1;
  const delta = PRICE_DELTA[purpose];
  return Math.max(0, 1 - ((P - Bt) / (delta * Bt)) ** 1.5);
}

export type AreaMatch = "preferred" | "adjacent" | "other";
const PI: Record<AreaMatch, number> = { preferred: 1, adjacent: 0.5, other: 0 };

export interface Anchor { weight: number; minutes: number }

/** Weighted mean travel time to the anchors, minutes. null with no anchor (or no positive weight): vLoc then drops the C term. */
export function anchorMinutes(anchors: readonly Anchor[]): number | null {
  const w = anchors.reduce((a, x) => a + x.weight, 0);
  if (anchors.length === 0 || !(w > 0)) return null;
  return anchors.reduce((a, x) => a + x.weight * x.minutes, 0) / w;
}

/** Before routing exists: T ≈ 1.3 · straight-line distance at 30 km/h (an estimate, labelled so). */
export const estimateMinutes = (straightLineKm: number): number => ((1.3 * straightLineKm) / 30) * 60;

/** v_loc = 0.45π + 0.35·exp(−C/25) + 0.20a; with no anchors the C term is dropped and the rest divided by 0.65. */
export function vLoc(input: { area: AreaMatch; anchorMinutes: number | null; activityShare: number }): number {
  const pi = PI[input.area];
  const a = clamp(input.activityShare, 0, 1);
  if (input.anchorMinutes === null) return (0.45 * pi + 0.2 * a) / 0.65;
  return 0.45 * pi + 0.35 * Math.exp(-input.anchorMinutes / 25) + 0.2 * a;
}

/** v_area. `bedrooms` is given only when bedrooms is a SOFT preference; a hard filter gives min(1, A/A_t). */
export function vArea(input: { area: number; target: number; bedrooms?: { have: number; required: number } }): number {
  const size = Math.min(1, input.area / input.target);
  if (!input.bedrooms) return size;
  const { have, required } = input.bedrooms;
  const r = have >= required ? 1 : have === required - 1 ? 0.5 : 0;
  return 0.7 * size + 0.3 * r;
}

export const AMENITY_TAU_M: Record<string, number> = { transit: 400, supermarket: 500, pharmacy: 500, mosque: 500, school: 700, park: 800, hospital: 2500 };

export interface AmenityRequest { category: string; weight: number; distanceM: number | null }

/** v_amen = Σ (u_c/Σu)·exp(−d_c/τ_c). distanceM null = nothing within 2 km: 0 in a well-covered area, 0.5 "missing" where OSM coverage is poor. */
export function vAmen(requests: readonly AmenityRequest[], coverage: "well" | "poor"): { v: number; missing: boolean } {
  const total = requests.reduce((a, r) => a + r.weight, 0);
  // No amenity requested = no request for the criterion: the caller drops it from K_u (SPEC §40.2); it is not a 0.5 "missing".
  if (requests.length === 0 || !(total > 0)) throw new Error("vAmen: no amenity requested; drop the amenities criterion instead");
  let missing = false;
  let v = 0;
  for (const r of requests) {
    let term: number;
    if (r.distanceM === null) {
      if (coverage === "poor") {
        term = MISSING_VALUE;
        missing = true;
      } else term = 0;
    } else term = Math.exp(-r.distanceM / (AMENITY_TAU_M[r.category] ?? 500));
    v += (r.weight / total) * term;
  }
  return { v, missing };
}

export type Finishing = "super_deluxe" | "deluxe" | "standard" | "unfinished";
const FINISH: Record<Finishing, number> = { super_deluxe: 1, deluxe: 0.8, standard: 0.55, unfinished: 0.3 };

/** v_specs for buildings = 0.50·exp(−age/25) + 0.30·f + 0.20·e_x; no extras requested → drop that term, divide by 0.80. */
export function vSpecsBuilding(input: { ageYears: number | null; finishing: Finishing | null; extrasShare: number | null }): number {
  const age = input.ageYears === null ? MISSING_VALUE : Math.exp(-input.ageYears / 25);
  const f = input.finishing === null ? MISSING_VALUE : FINISH[input.finishing];
  if (input.extrasShare === null) return (0.5 * age + 0.3 * f) / 0.8;
  return 0.5 * age + 0.3 * f + 0.2 * input.extrasShare;
}

/** v_specs for land = 0.60·z + 0.40·s (z: zoning in the requested set, s: share of paved road / power / water). */
export function vSpecsLand(input: { zoningInRequestedSet: boolean; servicesShare: number }): number {
  return 0.6 * (input.zoningInRequestedSet ? 1 : 0) + 0.4 * input.servicesShare;
}

export interface CriterionValue { v: number | null | undefined }
export interface MatchInput {
  weights: Weights;
  /** The criteria the user has a request for (K_u). Others are dropped. */
  requested: readonly Criterion[];
  /** v_k per criterion; null/undefined = cannot be computed → 0.5 with reason "missing". */
  values: Partial<Record<Criterion, number | null>>;
}
export interface Contribution { criterion: Criterion; weight: number; v: number; missing: boolean }
export interface MatchResult {
  score: number;
  contributions: Contribution[];
  /** Top 3 criteria by w_k·v_k. */
  reasons: Criterion[];
  /** Criteria with w_k·(1−v_k) ≥ 0.10 (w_k normalised over K_u). */
  weaknesses: Criterion[];
}

/** MatchScore = 100 · Σ_{k∈K_u} w_k v_k / Σ_{k∈K_u} w_k. Reasons and weaknesses use the weights normalised over K_u. */
export function matchScore(input: MatchInput): MatchResult {
  const ks = CRITERIA.filter((k) => input.requested.includes(k));
  if (ks.length === 0) throw new Error("matchScore: no requested criterion");
  const wSum = ks.reduce((a, k) => a + input.weights[k], 0);
  const contributions = ks.map((k) => {
    const raw = input.values[k];
    const missing = raw === null || raw === undefined;
    return { criterion: k, weight: input.weights[k] / wSum, v: missing ? MISSING_VALUE : clamp(raw, 0, 1), missing };
  });
  const score = 100 * contributions.reduce((a, c) => a + c.weight * c.v, 0);
  const reasons = [...contributions].sort((a, b) => b.weight * b.v - a.weight * a.v).slice(0, 3).map((c) => c.criterion);
  const weaknesses = contributions.filter((c) => c.weight * (1 - c.v) >= 0.1).map((c) => c.criterion);
  return { score, contributions, reasons, weaknesses };
}
