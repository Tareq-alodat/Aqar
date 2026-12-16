/**
 * Map features that are designed and built in UI-2c (SPEC §5.7) but wait for a later milestone: each one renders
 * nothing while its entry here is `true` (no dead buttons, §32). Their flags exist since 7f-flags (`alerts` for save
 * search, `closed_prices` for the closed-prices tab), but turning a flag on must not show a feature whose milestone
 * is not built: the milestone that builds it removes its entry here and reads the flag instead.
 */
export const NOT_YET = {
  /** "Save this search": needs saved searches (milestone 8, flag `alerts`, §33.1). */
  saveSearch: true,
  /** The list's closed-prices tab: needs verified final prices and approved reference deals (milestone 12b, flag `closed_prices`). */
  closedPrices: true,
} as const;

export type NotYetFeature = keyof typeof NOT_YET;

/** Whether a not-yet feature may show (the tests also call it with an override to check both states). */
export function isReady(feature: NotYetFeature, overrides: Partial<Record<NotYetFeature, boolean>> = {}): boolean {
  return !(overrides[feature] ?? NOT_YET[feature]);
}

/**
 * The layers control's entries (SPEC §5.7): the area outlines and names, and the prices in the pins (off: every
 * listing is a dot); milestone 12d adds the heat-map layers. The control is hidden while it would have a single entry.
 */
export const MAP_LAYERS = ["outlines", "prices"] as const;
export type MapLayer = (typeof MAP_LAYERS)[number];
