import { currentAppEnv, env, type AppEnv } from "../../kernel";

/**
 * Listing intake, phase 1 (SPEC §7, §32): the ownership & price, payment-plan and finishes steps of the submit
 * wizard. Until the flag registry (milestone 7f-flags) exists this is the env switch `LISTING_INTAKE`: unset means
 * on in development and off in staging and production, like every new feature. With it off the wizard shows its
 * earlier five steps and the `intake` save step is refused as if it did not exist.
 */
export function listingIntakeEnabled(value: "true" | "false" | undefined = env.LISTING_INTAKE, appEnv: AppEnv = currentAppEnv()): boolean {
  if (value !== undefined) return value === "true";
  return appEnv === "development";
}
