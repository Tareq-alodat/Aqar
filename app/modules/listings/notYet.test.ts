import { describe, expect, it } from "vitest";
import { isReady, NOT_YET } from "./notYet";

/** SPEC §32: features waiting for a later milestone render nothing until their entry is turned off (7f-flags). */
describe("listing page NOT_YET", () => {
  it("hides watch listing, the price indicator and the visited badge for now", () => {
    expect(NOT_YET).toEqual({ watchListing: true, priceIndicator: true, visitedBadge: true });
    for (const f of ["watchListing", "priceIndicator", "visitedBadge"] as const) {
      expect(isReady(f)).toBe(false);
      expect(isReady(f, { [f]: false })).toBe(true);
    }
  });
});
