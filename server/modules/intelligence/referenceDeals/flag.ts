import { isFeatureEnabled, type FlagReadContext } from "../../../kernel";

/**
 * Reference deals from partner offices (SPEC §28.9, milestone 12a; flag `reference_deals`, SPEC §32): on in
 * development and off in staging and production by default; the super_admin changes it on the feature-flags screen.
 * With it off the back-office page is not in the navigation, the pages answer 404, every endpoint answers 404 as if
 * it did not exist and the reminder step does nothing.
 */
export function referenceDealsEnabled(ctx?: FlagReadContext): boolean {
  return isFeatureEnabled("reference_deals", ctx);
}
