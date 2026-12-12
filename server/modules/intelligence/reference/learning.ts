// Behavioural learning (SPEC §40.4): BPR-style pairwise update. Only with the `behavioural_personalization` consent, per purpose.
import { sigmoid } from "./math";
import { CRITERIA, type Criterion, type Purpose, type Weights } from "./matchScore";

export type Signal = "card_open" | "dwell_20s" | "photos" | "save" | "share" | "compare" | "enquiry" | "viewing" | "offer";
/** s: raw signal strength. */
export const SIGNAL_STRENGTH: Record<Signal, number> = { card_open: 1, dwell_20s: 1, photos: 1, save: 3, share: 3, compare: 4, enquiry: 6, viewing: 8, offer: 10 };
const PASSIVE: ReadonlySet<Signal> = new Set<Signal>(["card_open", "dwell_20s", "photos"]);

/** Signal strength s after the purpose rule: passive signals count ×0.5 in the investment purpose. */
export function signalStrength(signal: Signal, purpose: Purpose): number {
  return SIGNAL_STRENGTH[signal] * (purpose === "investment" && PASSIVE.has(signal) ? 0.5 : 1);
}

/** c = ln(1 + s) / ln(11): 0 at s = 0, 1 at s = 10. */
export const confidence = (s: number): number => Math.log(1 + s) / Math.log(11);

/**
 * ψ = min(5, log2(pos + 1)), where pos is the **1-based** position of **p+** (the engaged item) in the list the user saw:
 * the first card is position 1 (ψ = 1), never 0. A click on a lower-ranked item while the user skipped higher-ranked ones
 * is the strong signal (the user passed over what the order put first), so it counts more; a click on the top card,
 * which users click partly because it is first, counts least.
 */
export function positionWeight(pos: number): number {
  if (!Number.isInteger(pos) || pos < 1) throw new Error(`positionWeight: positions are 1-based integers (got ${pos})`);
  return Math.min(5, Math.log2(pos + 1));
}

export type Vector = Record<Criterion, number>;

/** Δ = Σ w_k (v_k(p+) − v_k(p−)) */
export function margin(w: Weights, vPlus: Vector, vMinus: Vector): number {
  return CRITERIA.reduce((a, k) => a + w[k] * (vPlus[k] - vMinus[k]), 0);
}

/** g = c·ψ·(1 − σ(10Δ)): near 0 when the current weights already rank p+ well above p−. */
export const gradientScale = (c: number, psi: number, delta: number): number => c * psi * (1 - sigmoid(10 * delta));

export const WEIGHT_FLOOR = 0.02;

/**
 * Projection onto the allowed weights: every weight ≥ 0.02 and the sum exactly 1 (5 criteria).
 * w_k = 0.02 + 0.90 · max(0, w̃_k − 0.02) / Σ_j max(0, w̃_j − 0.02); everything at or below the floor → uniform.
 *
 * It is the identity on a vector that is already allowed (each ≥ 0.02, sum 1), so applying it again changes nothing.
 * The v7 draft's `0.02 + 0.90·max(0, w̃)/Σ max(0, w̃)` mapped a valid w to 0.02 + 0.9·w and, applied after every update,
 * pulled every profile toward uniform 0.2 (formulas-v7.md §11.1, fixed).
 */
export function floorAndNormalise(raw: Weights): Weights {
  const pos = CRITERIA.map((k) => Math.max(0, raw[k] - WEIGHT_FLOOR));
  const total = pos.reduce((a, b) => a + b, 0);
  const free = 1 - WEIGHT_FLOOR * CRITERIA.length;
  const out = {} as Weights;
  CRITERIA.forEach((k, i) => {
    out[k] = WEIGHT_FLOOR + free * (total === 0 ? 1 / CRITERIA.length : pos[i]! / total);
  });
  return out;
}

/**
 * One BPR step for the pair (p+, p−). The stored learned state is the **raw** vector w̃ (unconstrained); the margin Δ uses
 * the projected weights (what the user's order actually used), and the floor is applied only when the weights are used
 * (`effectiveWeights`), never written back into the state:
 *   Δ = Σ proj(w̃)_k (v_k(p+) − v_k(p−)),  w̃_k ← w̃_k + η·g·(v_k(p+) − v_k(p−)).
 */
export function bprUpdate(args: { raw: Weights; vPlus: Vector; vMinus: Vector; c: number; psi: number; eta: number }): Weights {
  const delta = margin(floorAndNormalise(args.raw), args.vPlus, args.vMinus);
  const g = gradientScale(args.c, args.psi, delta);
  const next = {} as Weights;
  for (const k of CRITERIA) next[k] = args.raw[k] + args.eta * g * (args.vPlus[k] - args.vMinus[k]);
  return next;
}

export interface SignalEvent { s: number; ageDays: number }

/** N = Σ s_i · exp(−Δt_i / 30 days) */
export const evidence = (events: readonly SignalEvent[]): number => events.reduce((a, e) => a + e.s * Math.exp(-e.ageDays / 30), 0);

/** η = 0.05 / (1 + 0.02N): learning slows as evidence grows. */
export const learningRate = (N: number): number => 0.05 / (1 + 0.02 * N);

/** τ = N / (N + 15): trust in the learned weights. */
export const trust = (N: number): number => N / (N + 15);

/**
 * w_eff = (1−τ)·w_prior + τ·proj(w̃_learned), except a weight the user set explicitly, which is used as is and never learned.
 * `learnedRaw` is the stored raw state from `bprUpdate`; the floor/normalisation is applied here, at use.
 */
export function effectiveWeights(args: { prior: Weights; learnedRaw: Weights; N: number; explicit?: Partial<Weights> }): Weights {
  const t = trust(args.N);
  const learned = floorAndNormalise(args.learnedRaw);
  const out = {} as Weights;
  for (const k of CRITERIA) out[k] = args.explicit?.[k] ?? (1 - t) * args.prior[k] + t * learned[k];
  return out;
}
