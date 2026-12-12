/**
 * Provenance guard (SPEC §40.2, §40.15): official aggregates (T3) are priors for trend, liquidity and supply, never a
 * unit price, and can never be written into a valuation input. 12b's input builder must call this for every observation.
 */
const OBSERVATION_TIERS = new Set(["T1", "T2", "T5"]);

export class NotAValuationInputError extends Error {
  constructor(tier: string) {
    super(`Tier ${tier} data is not a valuation observation (only T1, T2 and T5 are).`);
  }
}

export function assertValuationInputTier(tier: string): void {
  if (!OBSERVATION_TIERS.has(tier)) throw new NotAValuationInputError(tier);
}
