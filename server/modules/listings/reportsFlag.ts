import { currentAppEnv, env, type AppEnv } from "../../kernel";

/**
 * "Report a problem with this listing" (SPEC §10, flag `listing_reports` in §32.4): the button on the listing page,
 * its endpoint and the supervisors' report queue. Until the flag registry (milestone 7f-flags) exists this is the
 * env switch `LISTING_REPORTS`: unset means on in development and off in staging and production, like every new
 * feature. With it off the button is not rendered, the queue is not in the back-office navigation and every
 * report endpoint answers 404 as if it did not exist.
 */
export function listingReportsEnabled(value: "true" | "false" | undefined = env.LISTING_REPORTS, appEnv: AppEnv = currentAppEnv()): boolean {
  if (value !== undefined) return value === "true";
  return appEnv === "development";
}
