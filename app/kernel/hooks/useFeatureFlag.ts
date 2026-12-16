import type { FeatureFlagKey } from "../shared/featureFlags";
import { useRootData } from "../rootData";

/**
 * A feature flag in a component (SPEC §32.2): only flags marked `client` in the registry reach the browser, through
 * the root loader; any other key reads as off here (the server decides it in the route's loader instead).
 */
export function useFeatureFlag(key: FeatureFlagKey): boolean {
  return useRootData()?.flags[key] === true;
}
