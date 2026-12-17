/**
 * Feature flags for loaders and actions (SPEC §32): read from the server's memory, no query. Pass the signed-in user
 * and the country where they matter; the environment is the server's own.
 */
export { clientFeatureFlags, isFeatureEnabled, type FlagReadContext } from "../../../server/kernel";
