import { describe, expect, it } from "vitest";
import { listingIntakeEnabled } from "./intakeFlag";

/** SPEC §32: a new feature is on in development and off in staging and production unless set. */
describe("listingIntakeEnabled", () => {
  it("defaults by environment and follows LISTING_INTAKE when set", () => {
    expect(listingIntakeEnabled(undefined, "development")).toBe(true);
    expect(listingIntakeEnabled(undefined, "staging")).toBe(false);
    expect(listingIntakeEnabled(undefined, "production")).toBe(false);
    expect(listingIntakeEnabled("true", "production")).toBe(true);
    expect(listingIntakeEnabled("false", "development")).toBe(false);
  });
});
