import { describe, expect, it } from "vitest";
import { AUTO_FLAG_LEVELS, blocksBulkApprove, compareFlags, RISK_FLAG_TYPES } from "../../../../app/modules/risk/shared";
import { CHECKED_FLAG_TYPES, sameDetails } from "./riskFlagService";

describe("listing risk flags (SPEC §31)", () => {
  it("fixed levels: the moved checks are warnings, same building info, the price below the administrative value danger", () => {
    expect(AUTO_FLAG_LEVELS).toEqual({
      location_review: "warning",
      type_review: "warning",
      dls_area_mismatch: "warning",
      dls_pin_distance: "warning",
      duplicate_identifier: "warning",
      same_building: "info",
      licence_grace: "warning",
      price_below_admin_value: "danger",
    });
    expect(RISK_FLAG_TYPES).toContain("staff_concern");
  });

  it("the system re-checks every auto flag but the migration's type review", () => {
    expect(CHECKED_FLAG_TYPES).not.toContain("type_review");
    expect(CHECKED_FLAG_TYPES).toHaveLength(Object.keys(AUTO_FLAG_LEVELS).length - 1);
  });

  it("only warning and danger block bulk approve", () => {
    expect(blocksBulkApprove("info")).toBe(false);
    expect(blocksBulkApprove("warning")).toBe(true);
    expect(blocksBulkApprove("danger")).toBe(true);
  });

  it("orders danger, then warning, then info", () => {
    const flags = [
      { type: "same_building" as const, level: "info" as const },
      { type: "duplicate_identifier" as const, level: "warning" as const },
      { type: "price_below_admin_value" as const, level: "danger" as const },
      { type: "location_review" as const, level: "warning" as const },
    ];
    expect([...flags].sort(compareFlags).map((f) => f.type)).toEqual(["price_below_admin_value", "location_review", "duplicate_identifier", "same_building"]);
  });

  it("compares figures whatever the key order", () => {
    expect(sameDetails({ a: 1, b: "x" }, { b: "x", a: 1 })).toBe(true);
    expect(sameDetails({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameDetails({ a: 1 }, { a: 1, b: null })).toBe(true);
    expect(sameDetails({}, { a: 1 })).toBe(false);
  });
});
