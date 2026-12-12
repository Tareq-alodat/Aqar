// Backtesting metrics (SPEC §40.12). The estimate must be the one frozen BEFORE the deal date.
import { median } from "./math";

export const logError = (actual: number, estimate: number): number => Math.log(actual / estimate);
/** MdAPE: median absolute percentage error, |P_actual − V̂| / P_actual. */
export const mdape = (pairs: readonly { actual: number; est: number }[]): number => median(pairs.map((p) => Math.abs(p.actual - p.est) / p.actual));
/** PPE_x: share of estimates within ±x of the actual price. */
export const ppe = (pairs: readonly { actual: number; est: number }[], x: number): number => pairs.filter((p) => Math.abs(p.actual - p.est) / p.actual <= x).length / pairs.length;
/** bias = median e, e = ln(P_actual / V̂) */
export const bias = (pairs: readonly { actual: number; est: number }[]): number => median(pairs.map((p) => logError(p.actual, p.est)));
/** Share of actual prices inside their interval; the target is 0.80 ± 0.03. */
export const coverage = (rows: readonly { actual: number; low: number; high: number }[]): number => rows.filter((r) => r.actual >= r.low && r.actual <= r.high).length / rows.length;
export const coverageOk = (c: number, target = 0.8, tol = 0.03): boolean => Math.abs(c - target) <= tol + 1e-12;
/** Brier score of probability forecasts. */
export const brier = (rows: readonly { p: number; outcome: 0 | 1 }[]): number => rows.reduce((a, r) => a + (r.p - r.outcome) ** 2, 0) / rows.length;
/** NDCG@k with binary or graded relevance listed in ranked order. */
export function ndcgAtK(relevanceInRankedOrder: readonly number[], k = 10): number {
  const dcg = (rels: readonly number[]) => rels.slice(0, k).reduce((a, r, i) => a + (2 ** r - 1) / Math.log2(i + 2), 0);
  const ideal = dcg([...relevanceInRankedOrder].sort((a, b) => b - a));
  return ideal === 0 ? 0 : dcg(relevanceInRankedOrder) / ideal;
}
/**
 * Promotion rule: better MdAPE on the held-out period (lower is better), no governorate worse than the margin, AND the
 * candidate's 80 % interval coverage on the held-out period within 0.80 ± 0.03 — a model with a better MdAPE but a broken
 * interval is not promoted.
 */
export function mayPromote(args: { candidate: number; current: number; perGovernorate: readonly { candidate: number; current: number }[]; margin: number; candidateCoverage: number }): boolean {
  return args.candidate < args.current && args.perGovernorate.every((g) => g.candidate <= g.current + args.margin) && coverageOk(args.candidateCoverage);
}
