import { afterEach, describe, expect, it } from "vitest";
import { setFeatureFlagRowsForTests } from "../../kernel";
import { listingIntakeEnabled } from "./intakeFlag";

/** SPEC §32: a new feature is on in development and off in staging and production unless the super_admin sets it. */
describe("listingIntakeEnabled", () => {
  afterEach(() => setFeatureFlagRowsForTests());

  it("follows the listing_intake flag: its code default, then the values set", () => {
    expect(listingIntakeEnabled()).toBe(true); // development default (the test environment)
    setFeatureFlagRowsForTests([{ key: "listing_intake", level: "country", levelValue: "JO", enabled: false, killSwitch: false }]);
    expect(listingIntakeEnabled({ country: "JO" })).toBe(false);
    expect(listingIntakeEnabled({ country: "KW" })).toBe(true);
  });
});
