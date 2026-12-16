import type { ClientFeatureFlags, FeatureFlagKey } from "~/kernel/shared";

/**
 * Listing-page parts that are designed and built in UI-3 (SPEC §10, §14.10) but wait for a later milestone. Each
 * reads its feature flag (SPEC §32) and renders nothing while it is off (no dead buttons, no empty sections). A flag
 * whose milestone is not built (`built: false` in `app/kernel/shared/featureFlags.ts`) is off everywhere, so the
 * registry is the one gate. (The UI-3 parts page, `/:lang/dev/listing-ui`, outside production builds, shows them all.)
 */
export const NOT_YET_FLAGS = {
  /** "Watch listing": a followed listing (`saved_properties` with price alerts on), milestone 8 (§33.1). */
  watchListing: "alerts",
  /** The price indicator (asking-price index, range and confidence): milestone 12b, §28.2. */
  priceIndicator: "price_indicator",
  /** The "Visited by an Aqarest supervisor" badge and its section: listing visits, milestone 9, §22.4. */
  visitedBadge: "visited_badge",
} as const satisfies Record<string, FeatureFlagKey>;

export type NotYetFeature = keyof typeof NOT_YET_FLAGS;

/** Whether a gated part may show, from the root loader's flags (`useRootData()?.flags`); none given: hidden. */
export function isReady(feature: NotYetFeature, flags: ClientFeatureFlags | undefined): boolean {
  return flags?.[NOT_YET_FLAGS[feature]] === true;
}
