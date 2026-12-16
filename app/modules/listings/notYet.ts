/**
 * Listing-page parts that are designed and built in UI-3 (SPEC §10, §14.10) but wait for a later milestone: each
 * one renders nothing while its entry here is `true` (no dead buttons, no empty sections, §32). Turning a feature
 * flag on (7f-flags) must not show a part whose milestone is not built: the milestone that builds it removes its
 * entry here and reads its flag instead. (The UI-3 parts page, `/:lang/dev/listing-ui`, outside production builds, shows them all.)
 */
export const NOT_YET = {
  /** "Watch listing": a followed listing (`saved_properties` with price alerts on), milestone 8, flag `alerts` (§33.1). */
  watchListing: true,
  /** The price indicator (asking-price index, range and confidence): milestone 12b, §28.2. */
  priceIndicator: true,
  /** The "Visited by an Aqarest supervisor" badge and its section: listing visits, milestone 9, §22.4. */
  visitedBadge: true,
} as const;

export type NotYetFeature = keyof typeof NOT_YET;

/** Whether a not-yet feature may show (the tests also call it with an override to check both states). */
export function isReady(feature: NotYetFeature, overrides: Partial<Record<NotYetFeature, boolean>> = {}): boolean {
  return !(overrides[feature] ?? NOT_YET[feature]);
}
