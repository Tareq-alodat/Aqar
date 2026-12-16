import type { ClientFeatureFlags, FeatureFlagKey } from "~/kernel/shared";

/**
 * Map features that are designed and built in UI-2c (SPEC §5.7) but wait for a later milestone. Each reads its
 * feature flag (SPEC §32) and renders nothing while the flag is off (no dead buttons). A flag whose milestone is not
 * built (`built: false` in `app/kernel/shared/featureFlags.ts`) is off everywhere, so the registry is the one gate:
 * the milestone that builds a feature sets `built: true` there and nothing here changes.
 */
export const NOT_YET_FLAGS = {
  /** "Save this search": saved searches, milestone 8 (§33.1). */
  saveSearch: "alerts",
  /** The list's closed-prices tab: verified final prices and approved reference deals, milestone 12b. */
  closedPrices: "closed_prices",
} as const satisfies Record<string, FeatureFlagKey>;

export type NotYetFeature = keyof typeof NOT_YET_FLAGS;

/** Whether a gated feature may show, from the root loader's flags (`useRootData()?.flags`); none given: hidden. */
export function isReady(feature: NotYetFeature, flags: ClientFeatureFlags | undefined): boolean {
  return flags?.[NOT_YET_FLAGS[feature]] === true;
}

/**
 * The layers control's entries (SPEC §5.7): the area outlines and names, and the prices in the pins (off: every
 * listing is a dot); milestone 12d adds the heat-map layers. The control is hidden while it would have a single entry.
 */
export const MAP_LAYERS = ["outlines", "prices"] as const;
export type MapLayer = (typeof MAP_LAYERS)[number];
