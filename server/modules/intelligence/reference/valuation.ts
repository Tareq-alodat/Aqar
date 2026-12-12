// Valuation and rent (SPEC §40.5). Log space throughout. Every constant is the v7 default of a versioned per-country setting.
import { kishNeff, weightedMedian, median, Z_80, stdev } from "./math";

export type Tier = "T1" | "T2" | "T3" | "T4" | "T5" | "T6";
/** Observation weights by provenance tier. T3 (aggregates) and T4 (open geodata) are never a unit price; T6 is an output, never an input. */
export const TIER_WEIGHT: Partial<Record<Tier, number>> = { T1: 1.0, T2: 0.8, T5: 0.4 };

export function tierWeight(tier: Tier): number {
  const w = TIER_WEIGHT[tier];
  if (w === undefined) throw new Error(`tier ${tier} is not a valuation observation`);
  return w;
}

/** α_a = n/(n+k)·ᾱ_a + k/(n+k)·α_parent, k = 10 (neighbourhood → city → governorate). */
export const shrinkArea = (n: number, own: number, parent: number, k = 10): number => (n / (n + k)) * own + (k / (n + k)) * parent;

/** ĝ_a = n/(n+15)·g_a + 15/(n+15)·ĝ_parent; the country prior is −0.05. */
export const COUNTRY_GAP_PRIOR = -0.05;
export const shrinkGap = (n: number, own: number, parent: number, k = 15): number => (n / (n + k)) * own + (k / (n + k)) * parent;

/** g_a = median ln(P_close / P_ask_last) over closed deals. */
export const askingToClosedGap = (pairs: readonly { close: number; askLast: number }[]): number => median(pairs.map((p) => Math.log(p.close / p.askLast)));

/** y_close = y_ask + ĝ  (y = ln price per m²). */
export const closedFromAsking = (yAsk: number, gap: number): number => yAsk + gap;

export interface Comparable {
  price: number;
  area: number;
  distanceM: number;
  ageDays: number;
  tier: Tier;
  /** βᵀ(x_p − x_c): hedonic adjustment for attribute differences, in log points. */
  attrAdjust: number;
  /** I_now − I_tc: the market index change from the deal date to now, in log points. */
  indexAdjust: number;
}

/** w_c = exp(−d/1000)·exp(−|ln(A_c/A_p)|/0.15)·exp(−age_days/180)·ω_tier */
export function comparableWeight(c: Pick<Comparable, "distanceM" | "area" | "ageDays" | "tier">, subjectArea: number): number {
  return Math.exp(-c.distanceM / 1000) * Math.exp(-Math.abs(Math.log(c.area / subjectArea)) / 0.15) * Math.exp(-c.ageDays / 180) * tierWeight(c.tier);
}

/**
 * ln P̂_c = ln P_c + βᵀ(x_p − x_c) + (I_now − I_tc) + [tier = T5]·ĝ
 * A T5 comparable is an approved ASKING price: it enters only after the asking → closed gap ĝ (SPEC §40.2), so every
 * comparable is on the closed-price basis of V. T1 / T2 are closed prices already. `gap` is required so that a caller
 * cannot forget it.
 */
export const adjustedLogPrice = (c: Comparable, gap: number): number => Math.log(c.price) + c.attrAdjust + c.indexAdjust + (c.tier === "T5" ? gap : 0);

/** V_comps = A_p · exp(weighted median of ln(P̂_c / A_c)); N_eff by Kish. `gap` = ĝ of the subject's area (applied to T5 comps). */
export function comparablesValue(subjectArea: number, comps: readonly Comparable[], gap: number): { value: number; nEff: number } {
  const ws = comps.map((c) => comparableWeight(c, subjectArea));
  const ys = comps.map((c) => adjustedLogPrice(c, gap) - Math.log(c.area));
  return { value: subjectArea * Math.exp(weightedMedian(ys, ws)), nEff: kishNeff(ws) };
}

/** ω = min(0.75, N_eff / 8); ln V = ω·ln V_comps + (1−ω)·ln V_hed */
export function blend(vComps: number, vHed: number, nEff: number): { value: number; omega: number } {
  const omega = Math.min(0.75, nEff / 8);
  return { value: Math.exp(omega * Math.log(vComps) + (1 - omega) * Math.log(vHed)), omega };
}

/** Split-conformal quantile: the ⌈(n+1)·0.8⌉-th smallest |ln P − ln V̂| (the largest when that rank exceeds n). */
export function conformalQuantile(absResiduals: readonly number[], coverage = 0.8): number {
  const n = absResiduals.length;
  if (n === 0) throw new Error("conformalQuantile: no residuals");
  const rank = Math.min(n, Math.ceil((n + 1) * coverage - 1e-9));
  return [...absResiduals].sort((a, b) => a - b)[rank - 1]!;
}

export const MIN_CALIBRATION_DEALS = 30;

/** q: conformal quantile once ≥ 30 held-out deals exist per type × governorate; before that 1.2816·max(σ, 0.10). */
export function intervalQ(absResiduals: readonly number[], sigma: number, minCalibration = MIN_CALIBRATION_DEALS): number {
  return absResiduals.length >= minCalibration ? conformalQuantile(absResiduals) : Z_80 * Math.max(sigma, 0.1);
}

/** q_eff = q·sqrt(1 + 1/N_eff) */
export const effectiveQ = (q: number, nEff: number): number => q * Math.sqrt(1 + 1 / nEff);

export interface Interval { low: number; high: number; width: number; qEff: number }
/** [V·e^−q_eff, V·e^+q_eff]; W = 2·q_eff. */
export function interval(V: number, qEff: number): Interval {
  return { low: V * Math.exp(-qEff), high: V * Math.exp(qEff), width: 2 * qEff, qEff };
}

export type Reliability = "high" | "medium" | "low" | "insufficient";
/**
 * high: N_eff ≥ 6 and W ≤ 0.25; medium: N_eff ≥ 3 and W ≤ 0.40; insufficient: N_eff < 3 and area sample < 10 (numbers NULL
 * by DB CHECK); otherwise low.
 * By design "high" cannot be reached before 30 calibration deals: the fallback q = 1.2816·max(σ, 0.10) ≥ 0.128 gives
 * W = 2·q·sqrt(1 + 1/N_eff) > 0.256 > 0.25 for any N_eff.
 */
export function reliability(args: { nEff: number; width: number; areaSample: number }): Reliability {
  if (args.nEff < 3 && args.areaSample < 10) return "insufficient";
  if (args.nEff >= 6 && args.width <= 0.25) return "high";
  if (args.nEff >= 3 && args.width <= 0.4) return "medium";
  return "low";
}

/**
 * The asking-price equivalent of a closed-price value: V_ask = V·e^−ĝ. V (and its interval) is on the closed-price basis
 * (asking + ĝ, ĝ ≈ −0.05), so an asking price is compared with V·e^−ĝ, never with V itself — otherwise every listing would be
 * pushed about 5 % toward "above range".
 */
export const askingEquivalent = (closedValue: number, gap: number): number => closedValue * Math.exp(-gap);

export type PriceLabel = "below_range" | "within_range" | "above_range";
/**
 * The only public classification (SPEC §28.2): ضمن النطاق / أقل من النطاق / أعلى من النطاق.
 * The asking price is compared with the interval moved to the asking basis: [low·e^−ĝ, high·e^−ĝ].
 */
export function priceLabel(asking: number, iv: Pick<Interval, "low" | "high">, gap: number): PriceLabel {
  const low = askingEquivalent(iv.low, gap);
  const high = askingEquivalent(iv.high, gap);
  return asking < low ? "below_range" : asking > high ? "above_range" : "within_range";
}

/** Residual spread helper for the pre-calibration fallback. */
export const residualSigma = (logResiduals: readonly number[]): number => stdev(logResiduals);
