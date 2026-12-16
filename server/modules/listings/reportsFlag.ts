import { isFeatureEnabled, type FlagReadContext } from "../../kernel";

/**
 * "Report a problem with this listing" (SPEC §10, flag `listing_reports` in §32.4): the button on the listing page,
 * its endpoint and the supervisors' report queue. On in development and off in staging and production by default;
 * the super_admin changes it on the feature-flags screen. With it off the button is not rendered, the queue is not in
 * the back-office navigation and every report endpoint answers 404 as if it did not exist.
 */
export function listingReportsEnabled(ctx?: FlagReadContext): boolean {
  return isFeatureEnabled("listing_reports", ctx);
}
