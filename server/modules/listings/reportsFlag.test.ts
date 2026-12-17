import { afterEach, describe, expect, it } from "vitest";
import { setFeatureFlagRowsForTests } from "../../kernel";
import { listingReportsEnabled } from "./reportsFlag";

/** SPEC §32: a new feature is on in development and off in staging and production unless the super_admin sets it. */
describe("listingReportsEnabled", () => {
  afterEach(() => setFeatureFlagRowsForTests());

  it("follows the listing_reports flag: its code default, then the values set", () => {
    expect(listingReportsEnabled()).toBe(true); // development default (the test environment)
    setFeatureFlagRowsForTests([{ key: "listing_reports", level: "global", levelValue: null, enabled: false, killSwitch: false }]);
    expect(listingReportsEnabled()).toBe(false);
    setFeatureFlagRowsForTests([{ key: "listing_reports", level: "user_group", levelValue: "role:supervisor", enabled: false, killSwitch: false }]);
    expect(listingReportsEnabled({ user: { id: 7, role: "supervisor" } })).toBe(false);
    expect(listingReportsEnabled({ user: { id: 8, role: "owner" } })).toBe(true);
  });
});
