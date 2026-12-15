import { describe, expect, it } from "vitest";
import { getT } from "~/kernel/i18n";
import { PIN_TEXT_MAX_WIDTH, SHAPE } from "~/kernel/map";
import { buildingCount, buildingNoun, buildingPinLabel, buildingStyle, floorLabel } from "./buildingLabel";

/** Building labels (SPEC §4.3, §5.4): nouns by unit type, Arabic plural forms by Intl.PluralRules("ar"). */
describe("building labels", () => {
  const ar = getT("ar");
  const en = getT("en");

  it("Arabic plural forms for 1, 2, 3, 11 and 100", () => {
    expect([1, 2, 3, 11, 100].map((n) => buildingCount(ar, n, ["apartment"]))).toEqual(["شقة واحدة", "شقتان", "3 شقق", "11 شقة", "100 شقة"]);
    expect([1, 2, 3, 11, 100].map((n) => buildingCount(ar, n, ["office"]))).toEqual(["مكتب واحد", "مكتبان", "3 مكاتب", "11 مكتبًا", "100 مكتب"]);
    expect([1, 2, 3, 11, 100].map((n) => buildingCount(ar, n, ["apartment", "shop"]))).toEqual(["وحدة واحدة", "وحدتان", "3 وحدات", "11 وحدةً", "100 وحدة"]);
    expect([1, 2, 3].map((n) => buildingCount(en, n, ["apartment"]))).toEqual(["1 apartment", "2 apartments", "3 apartments"]);
  });

  it("nouns: apartments (incl. hotel apartments), one other unit type, or units when mixed", () => {
    expect(buildingNoun(["apartment", "hotel_apartment"])).toBe("apartments");
    expect(buildingNoun(["office"])).toBe("offices");
    expect(buildingNoun(["clinic"])).toBe("clinics");
    expect(buildingNoun(["office", "shop"])).toBe("units");
  });

  it("the pin label: count and lowest price; without a price, the count alone", () => {
    expect(buildingPinLabel(ar, 3, ["apartment"], 85_000, null)).toBe("3 شقق · من 85K");
    expect(buildingPinLabel(en, 3, ["apartment"], 85_000, null)).toBe("3 apartments · from 85K");
    expect(buildingPinLabel(en, 2, ["office"], null, null)).toBe("2 offices");
  });

  it("the pin style follows a shared listing type, else neutral", () => {
    expect(buildingStyle(["rent"])).toBe("rent");
    expect(buildingStyle(["rent", "sale"])).toBe("neutral");
  });

  it("a mixed building's pin has its own shape, never rent's box (SPEC §5.2: shape carries the meaning)", () => {
    // `listing_types` as /map/points returns it for the seeded Abdoun building (sale, rent, sale units).
    const mixed = buildingStyle(["rent", "sale"]);
    expect(SHAPE[mixed]).not.toBe(SHAPE.rent);
    // Every style is told apart by shape alone.
    expect(new Set(Object.values(SHAPE)).size).toBe(Object.keys(SHAPE).length);
  });

  it("the longest building labels fit on one pin line, so the pin and its glyph never grow taller", () => {
    const longest = [ar, en].flatMap((t) =>
      (["apartments", "offices", "units"] as const).map((noun) =>
        buildingPinLabel(t, 99, noun === "apartments" ? ["apartment"] : noun === "offices" ? ["office"] : ["office", "shop"], 1_250_000, "monthly"),
      ),
    );
    // A bold Latin or Arabic character is at most about 0.75 em wide.
    for (const label of longest) expect(label.length * 0.75).toBeLessThan(PIN_TEXT_MAX_WIDTH);
    expect(PIN_TEXT_MAX_WIDTH).toBeGreaterThan(10); // MapLibre's default (10 em) wrapped "2 offices · from 600/yr".
  });

  it("floors: الأرضي for 0, the number otherwise, nothing when unknown", () => {
    expect(floorLabel(ar, 0)).toBe("الأرضي");
    expect(floorLabel(ar, 2)).toBe("الطابق 2");
    expect(floorLabel(en, 0)).toBe("Ground floor");
    expect(floorLabel(en, null)).toBeNull();
  });
});
