import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS, resolveFeatureFlag } from "~/kernel/shared";
import { isReady, NOT_YET_FLAGS } from "./notYet";

/** SPEC §32: listing-page parts waiting for a later milestone read their flags; unbuilt flags are off everywhere. */
describe("listing page parts behind flags", () => {
  it("watch listing, the price indicator and the visited badge read alerts, price_indicator and visited_badge", () => {
    expect(NOT_YET_FLAGS).toEqual({ watchListing: "alerts", priceIndicator: "price_indicator", visitedBadge: "visited_badge" });
    for (const f of ["watchListing", "priceIndicator", "visitedBadge"] as const) {
      const key = NOT_YET_FLAGS[f];
      expect(isReady(f, undefined)).toBe(false);
      expect(isReady(f, { [key]: false })).toBe(false);
      expect(isReady(f, { [key]: true })).toBe(true);
      // Their milestones are not built: off in every environment, even with a value set on.
      expect(FEATURE_FLAGS[key].built).toBe(false);
      for (const environment of ["development", "staging", "production"] as const) {
        expect(resolveFeatureFlag(key, [{ key, level: "global", levelValue: null, enabled: true, killSwitch: false }], { environment }).enabled).toBe(false);
      }
    }
  });
});
