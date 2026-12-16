import { isFeatureEnabled, type FlagReadContext } from "../../kernel";

/**
 * Listing intake, phase 1 (SPEC §7, §32; flag `listing_intake`): the ownership & price, payment-plan and finishes
 * steps of the submit wizard, and floor plans. On in development and off in staging and production by default; the
 * super_admin changes it on the feature-flags screen. With it off the wizard shows its earlier five steps and the
 * `intake` save step is refused as if it did not exist.
 */
export function listingIntakeEnabled(ctx?: FlagReadContext): boolean {
  return isFeatureEnabled("listing_intake", ctx);
}
