// Pure helpers shared by the OR reference implementation (SPEC §40, docs/intelligence/formulas-v7.md).
// No database, no I/O, no clock, no randomness except the seeded generator below.
import { createHash } from "node:crypto";

export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** σ(x) = 1 / (1 + e^-x) */
export const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

/** Standard normal CDF Φ, via erfc (Numerical Recipes `erfcc`, fractional error < 1.2e-7). */
export function normalCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * z);
  const erfc =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))
    );
  // Φ(x) = 0.5 · erfc(−x/√2); erfc(−z) = 2 − erfc(z)
  return x >= 0 ? 1 - 0.5 * erfc : 0.5 * erfc;
}

/** Z value of the 90 % two-sided normal interval (80 % central coverage): Φ⁻¹(0.9). */
export const Z_80 = 1.2816;

export const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

/** Kish effective sample size: N_eff = (Σw)² / Σw². 0 for no weight. */
export function kishNeff(weights: readonly number[]): number {
  const s = sum(weights);
  const s2 = sum(weights.map((w) => w * w));
  return s2 === 0 ? 0 : (s * s) / s2;
}

/** Weighted median: the smallest value whose cumulative weight reaches half of the total. */
export function weightedMedian(values: readonly number[], weights: readonly number[]): number {
  if (values.length === 0 || values.length !== weights.length) throw new Error("weightedMedian: need equal, non-empty arrays");
  const pairs = values.map((v, i) => ({ v, w: weights[i]! })).sort((a, b) => a.v - b.v);
  const total = sum(pairs.map((p) => p.w));
  let acc = 0;
  for (const p of pairs) {
    acc += p.w;
    if (acc >= total / 2) return p.v;
  }
  return pairs[pairs.length - 1]!.v;
}

/** Plain median (average of the two middle values for an even count). */
export function median(xs: readonly number[]): number {
  if (xs.length === 0) throw new Error("median: empty");
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Linear-interpolation percentile, p in [0, 1] (the "type 7" definition). */
export function percentile(xs: readonly number[], p: number): number {
  if (xs.length === 0) throw new Error("percentile: empty");
  const s = [...xs].sort((a, b) => a - b);
  const h = (s.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  return s[lo]! + (s[hi]! - s[lo]!) * (h - lo);
}

/** Population standard deviation. */
export function stdev(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const m = sum(xs) / xs.length;
  return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / xs.length);
}

/** sha256(a || b) as hex. Used for the daily deterministic tie-break (SPEC §40.3). */
export function sha256Hex(...parts: string[]): string {
  return createHash("sha256").update(parts.join("")).digest("hex");
}

/** Small seeded generator (mulberry32) so reference simulations are reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
