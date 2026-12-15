// Best-fit default sort (SPEC §40.3, §5.4). Order = MatchScore desc; ties broken by sha256(property_id || UTC date).
// Only RankInput fields can reach the score: an explicit allow-list, so no lister, plan, quality or payment field can enter the ranking.
import { sha256Hex } from "./math";
import { matchScore, type Criterion, type MatchResult, type Weights } from "./matchScore";

/** The fields the ranking may read. Adding a field here is a neutrality-guard change (SPEC §40.3, CLAUDE.md "Neutrality"). */
export interface RankInput {
  propertyId: string;
  values: Partial<Record<Criterion, number | null>>;
}

export const RANK_INPUT_KEYS = ["propertyId", "values"] as const;

/**
 * Project any listing-shaped object onto the allow-list. Everything else is dropped.
 * This guards the ranking step only; the builder of `values` (OR-1) must carry its own neutrality test on the source row.
 */
export function toRankInput(listing: { propertyId: string; values: Partial<Record<Criterion, number | null>> } & Record<string, unknown>): RankInput {
  return { propertyId: listing.propertyId, values: { ...listing.values } };
}

/** UTC calendar date, YYYY-MM-DD. */
export const utcDate = (d: Date): string => d.toISOString().slice(0, 10);

/** Scores are rounded to this many decimals before comparing, so that equal-looking scores tie. */
export const SCORE_PRECISION = 4;
const roundScore = (x: number): number => Number(x.toFixed(SCORE_PRECISION));

export interface Ranked { propertyId: string; result: MatchResult }

export function bestFitOrder(listings: readonly RankInput[], ctx: { weights: Weights; requested: readonly Criterion[]; date: Date }): Ranked[] {
  const day = utcDate(ctx.date);
  const scored = listings.map((l) => {
    const result = matchScore({ weights: ctx.weights, requested: ctx.requested, values: l.values });
    return { propertyId: l.propertyId, result, key: roundScore(result.score), tie: sha256Hex(l.propertyId, day) };
  });
  scored.sort((a, b) => b.key - a.key || (a.tie < b.tie ? -1 : a.tie > b.tie ? 1 : 0));
  return scored.map(({ propertyId, result }) => ({ propertyId, result }));
}
