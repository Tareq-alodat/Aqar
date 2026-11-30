import { describe, expect, it } from "vitest";
import {
  allowedRentPeriods,
  extractTypeWords,
  groupOf,
  PROPERTY_GROUPS,
  PROPERTY_TYPE_CONFIG,
  PROPERTY_TYPES,
  possibleRentPeriods,
  typesInGroup,
} from "./propertyTypes";

describe("property taxonomy config (SPEC §4.1)", () => {
  it("every type has a config and belongs to exactly one group; every group has a type", () => {
    expect(Object.keys(PROPERTY_TYPE_CONFIG).sort()).toEqual([...PROPERTY_TYPES].sort());
    expect(PROPERTY_GROUPS.flatMap(typesInGroup).sort()).toEqual([...PROPERTY_TYPES].sort());
    for (const g of PROPERTY_GROUPS) expect(typesInGroup(g).length, g).toBeGreaterThan(0);
    expect(typesInGroup("land")).toEqual(["land"]);
    expect(groupOf("hotel")).toBe("commercial");
    expect(groupOf("hotel_apartment")).toBe("residential");
  });

  it("no bedrooms for land, warehouses and factories; floor number only for units in a building (and rooms)", () => {
    for (const t of ["land", "warehouse", "factory"] as const) expect(PROPERTY_TYPE_CONFIG[t].fields, t).not.toContain("bedrooms");
    const withFloor = PROPERTY_TYPES.filter((t) => PROPERTY_TYPE_CONFIG[t].fields.includes("floorNumber")).sort();
    expect(withFloor).toEqual(["apartment", "clinic", "hotel_apartment", "office", "room", "shop", "showroom"]);
    for (const t of PROPERTY_TYPES) if (PROPERTY_TYPE_CONFIG[t].unit) expect(withFloor, t).toContain(t);
  });

  it("land area for every type on its own plot", () => {
    const plot = PROPERTY_TYPES.filter((t) => PROPERTY_TYPE_CONFIG[t].ownPlot).sort();
    expect(plot).toEqual(
      ["chalet", "commercial_building", "factory", "farm", "hotel", "house", "mixed_use_building", "residential_building", "townhouse", "villa", "warehouse"].sort(),
    );
  });

  it("daily and weekly rent: chalets, farms, hotel apartments, and apartments only when furnished", () => {
    expect(allowedRentPeriods("chalet")).toContain("daily");
    expect(allowedRentPeriods("farm")).toContain("weekly");
    expect(allowedRentPeriods("hotel_apartment")).toContain("daily");
    expect(allowedRentPeriods("apartment", "no")).toEqual(["monthly", "yearly"]);
    expect(allowedRentPeriods("apartment", null)).toEqual(["monthly", "yearly"]);
    expect(allowedRentPeriods("apartment", "yes")).toEqual(["daily", "weekly", "monthly", "yearly"]);
    expect(allowedRentPeriods("apartment", "partial")).toContain("daily");
    expect(allowedRentPeriods("villa", "yes")).toEqual(["monthly", "yearly"]);
    expect(possibleRentPeriods("apartment")).toContain("daily");
    expect(PROPERTY_TYPE_CONFIG.room.listingTypes).toEqual(["rent"]);
  });
});

describe("type words in a text search (SPEC §5.6)", () => {
  it("turns type words into types and keeps the rest of the query", () => {
    expect(extractTypeWords("شقق للبيع عبدون")).toEqual({ types: ["apartment"], rest: "للبيع عبدون" });
    expect(extractTypeWords("شقة فندقية في الشميساني")).toEqual({ types: ["hotel_apartment"], rest: "في الشميساني" });
    expect(extractTypeWords("Villas in Dabouq")).toEqual({ types: ["villa"], rest: "in Dabouq" });
    expect(extractTypeWords("أرض او مزرعة")).toEqual({ types: ["farm", "land"], rest: "او" });
    expect(extractTypeWords("عبدون")).toEqual({ types: [], rest: "عبدون" });
    // Whole words only: "شققنا" is not "شقق", and "القصر" (a place) is not "قصر".
    expect(extractTypeWords("شققنا القصر").types).toEqual([]);
  });
});
