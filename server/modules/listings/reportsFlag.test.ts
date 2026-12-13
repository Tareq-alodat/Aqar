import { describe, expect, it } from "vitest";
import { listingReportsEnabled } from "./reportsFlag";

/** SPEC §32: a new feature is on in development and off in staging and production unless set. */
describe("listingReportsEnabled", () => {
  it("defaults by environment and follows LISTING_REPORTS when set", () => {
    expect(listingReportsEnabled(undefined, "development")).toBe(true);
    expect(listingReportsEnabled(undefined, "staging")).toBe(false);
    expect(listingReportsEnabled(undefined, "production")).toBe(false);
    expect(listingReportsEnabled("true", "production")).toBe(true);
    expect(listingReportsEnabled("false", "development")).toBe(false);
  });
});
