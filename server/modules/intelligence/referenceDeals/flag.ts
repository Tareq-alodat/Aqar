import { currentAppEnv, env, type AppEnv } from "../../../kernel";

/**
 * Reference deals from partner offices (SPEC §28.9, milestone 12a; flag `reference_deals`). Until the flag registry
 * (milestone 7f-flags) exists this is the env switch `REFERENCE_DEALS`: unset means on in development and off in
 * staging and production, like every new feature. With it off the back-office page is not in the navigation, the
 * pages answer 404, every endpoint answers 404 as if it did not exist and the reminder step does nothing.
 */
export function referenceDealsEnabled(value: "true" | "false" | undefined = env.REFERENCE_DEALS, appEnv: AppEnv = currentAppEnv()): boolean {
  if (value !== undefined) return value === "true";
  return appEnv === "development";
}
