// Market index, demand, competitiveness, advertiser pricing and the price–time curve (SPEC §40.8).
import { percentile, sigmoid } from "./math";

/** I_a,t = 100·exp(γ̂_a,t − γ̂_a,base) */
export const marketIndex = (gammaT: number, gammaBase: number): number => 100 * Math.exp(gammaT - gammaBase);

export interface UserEvent { userId: string; weight: number; ageDays: number }
export const MIN_DISTINCT_USERS = 10;

/** D_a,s = Σ_users max_e c_e·exp(−Δt/30): each user counts once per area × segment, by their strongest recent event. */
export function demand(events: readonly UserEvent[]): { D: number; users: number; shown: boolean } {
  const best = new Map<string, number>();
  for (const e of events) best.set(e.userId, Math.max(best.get(e.userId) ?? 0, e.weight * Math.exp(-e.ageDays / 30)));
  const D = [...best.values()].reduce((a, b) => a + b, 0);
  return { D, users: best.size, shown: best.size >= MIN_DISTINCT_USERS };
}
/** R = D / (S + 1), S = active comparable listings. */
export const demandRatio = (D: number, activeComparable: number): number => D / (activeComparable + 1);

/** Competitiveness = 100·(1 − F̂(ln(P/V))), F̂ the empirical CDF over active competing listings' ln(P/V). null (not shown) with no competitor. */
export function competitiveness(logRatio: number, competitors: readonly number[]): number | null {
  if (competitors.length === 0) return null;
  const F = competitors.filter((x) => x <= logRatio).length / competitors.length;
  return 100 * (1 - F);
}

export interface HazardParams { alpha: number[]; b1: number; b2: number; b3: number }
/** Weekly discrete-time hazard: logit h_t = α_t + β1 ln(p/V) + β2 ln R + β3 LQ. */
export const hazard = (t: number, p: HazardParams, price: number, V: number, R: number, LQ: number): number =>
  sigmoid((p.alpha[Math.min(t, p.alpha.length - 1)] ?? 0) + p.b1 * Math.log(price / V) + p.b2 * Math.log(R) + p.b3 * LQ);

/** F_T(p) = 1 − Π_{t<T}(1 − h_t) */
export function closeProbability(weeks: number, h: (t: number) => number, fromWeek = 0): number {
  let surv = 1;
  for (let t = fromWeek; t < weeks; t++) surv *= 1 - h(t);
  return 1 - surv;
}

export const PRICE_GOALS = { quick: { phi: 0.7, days: 60 }, balanced: { phi: 0.5, days: 90 }, patient: { phi: 0.3, days: 180 } } as const;

/** p* = argmax p·e^ĝ·F_T(p) s.t. F_T(p) ≥ φ, over a candidate grid. null when no candidate reaches φ. */
export function optimalPrice(args: { candidates: readonly number[]; F: (p: number) => number; gap: number; phi: number }): number | null {
  let best: { p: number; value: number } | null = null;
  for (const p of args.candidates) {
    const F = args.F(p);
    if (F < args.phi) continue;
    const value = p * Math.exp(args.gap) * F;
    if (!best || value > best.value) best = { p, value };
  }
  return best?.p ?? null;
}

/** Price-cut advice: the close probability conditional on surviving to t0 has dropped below φ. */
export const needsPriceCut = (weeks: number, h: (t: number) => number, t0: number, phi: number): boolean => closeProbability(weeks, h, t0) < phi;

/**
 * Before the data gate: three ASKING-price ranges, from the interval half-width q, centred on the asking equivalent of the
 * closed-price value, V_a = V·e^−ĝ: quick [V_a·e^−q, V_a], balanced [V_a·e^−q/2, V_a·e^q/2], patient [V_a, V_a·e^q].
 */
export function gateRanges(V: number, q: number, gap: number): Record<"quick" | "balanced" | "patient", [number, number]> {
  const Va = V * Math.exp(-gap);
  return { quick: [Va * Math.exp(-q), Va], balanced: [Va * Math.exp(-q / 2), Va * Math.exp(q / 2)], patient: [Va, Va * Math.exp(q)] };
}

/** Expected negotiation range: 25th–75th percentile of the area's asking→closed gap, only with ≥ 20 deals. */
export function negotiationRange(gaps: readonly number[]): [number, number] | null {
  return gaps.length < 20 ? null : [percentile(gaps, 0.25), percentile(gaps, 0.75)];
}

