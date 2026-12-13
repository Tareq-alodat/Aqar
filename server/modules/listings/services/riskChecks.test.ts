import { describe, expect, it } from "vitest";
import type { IdentifierFacts } from "./dlsService";
import { riskFlagsFor } from "./riskChecks";

/** SPEC §31.2: the auto risk checks, same rules as 7b–7d, plus the price below the DLS administrative value. */

const ident = (over: Partial<IdentifierFacts> = {}): IdentifierFacts => ({
  id: 7,
  scheme: "jo_land_parcel",
  value: "x",
  parts: null,
  key: "017900900000088",
  needsDlsNumbers: false,
  verified: true,
  duplicateIds: [],
  sameBuildingIds: [],
  others: [],
  dls: null,
  areaTolerancePct: 5,
  pinDistanceM: 150,
  ...over,
});

const check = (over: Partial<NonNullable<IdentifierFacts["dls"]>> = {}): NonNullable<IdentifierFacts["dls"]> => ({
  checkId: 1,
  adminPricePerSqm: 95,
  currency: "JOD",
  dlsAreaSqm: 1888,
  point: { lng: 35.9, lat: 31.9 },
  note: null,
  checkedBy: "Admin",
  checkedAt: "2026-12-10T10:00:00.000Z",
  area: null,
  pin: null,
  ...over,
});

const landSale = { property_type: "land" as const, listing_type: "sale" as const, price: "173000.000", currency: "JOD" };
const none = { location: null, identifiers: [], licence: null };
const types = (flags: Array<{ type: string }>) => flags.map((f) => f.type);

describe("riskFlagsFor", () => {
  it("nothing to flag: no flags", () => {
    expect(riskFlagsFor(landSale, none)).toEqual([]);
  });

  it("location review: the pin outside every boundary", () => {
    expect(riskFlagsFor(landSale, { ...none, location: { areaId: 12, distanceM: 900 } })).toEqual([{ type: "location_review", details: { areaId: 12, distanceM: 900 } }]);
  });

  it("DLS area and pin warnings use the identifier with the largest difference", () => {
    const flags = riskFlagsFor(
      { ...landSale, price: null },
      {
        ...none,
        identifiers: [
          ident({ id: 1, dls: check({ area: { listing: 1000, dls: 1100, diffPct: 9.1, warning: true }, pin: { distanceM: 200, warning: true } }) }),
          ident({ id: 2, dls: check({ area: { listing: 1000, dls: 1300, diffPct: 23.1, warning: true }, pin: { distanceM: 90, warning: false } }) }),
        ],
      },
    );
    expect(flags).toEqual([
      { type: "dls_area_mismatch", details: { identifierId: 2, listingAreaSqm: 1000, dlsAreaSqm: 1300, diffPct: 23.1, tolerancePct: 5 } },
      { type: "dls_pin_distance", details: { identifierId: 1, distanceM: 200, maxDistanceM: 150 } },
    ]);
  });

  it("duplicates are warnings; the same building is an info hint, counted apart from duplicates", () => {
    const flags = riskFlagsFor(landSale, { ...none, identifiers: [ident({ duplicateIds: [4], sameBuildingIds: [4, 9, 10] })] });
    expect(flags).toEqual([
      { type: "duplicate_identifier", details: { listings: 1 } },
      { type: "same_building", details: { listings: 2 } },
    ]);
  });

  it("licence in grace (or past it)", () => {
    expect(riskFlagsFor(landSale, { ...none, licence: { state: "grace", expiresOn: "2026-12-01", graceUntil: "2026-12-15" } })).toEqual([
      { type: "licence_grace", details: { state: "grace", expiresOn: "2026-12-01", graceUntil: "2026-12-15" } },
    ]);
  });

  describe("price below the DLS administrative value", () => {
    it("land sale below the latest check's price per m² × DLS area: danger figures", () => {
      const flags = riskFlagsFor(landSale, {
        ...none,
        identifiers: [ident({ id: 3, dls: check({ checkId: 1, adminPricePerSqm: 50, checkedAt: "2026-12-01T00:00:00.000Z" }) }), ident({ id: 4, dls: check({ checkId: 2 }) })],
      });
      expect(flags).toEqual([
        { type: "price_below_admin_value", details: { identifierId: 4, askingPrice: 173000, adminValue: 179360, adminPricePerSqm: 95, dlsAreaSqm: 1888, shortfallPct: 3.5, currency: "JOD" } },
      ]);
    });

    it("at or above the administrative value: no flag", () => {
      expect(riskFlagsFor({ ...landSale, price: "179360" }, { ...none, identifiers: [ident({ dls: check() })] })).toEqual([]);
    });

    it("types on their own plot count; units in a building, rents and exchanges do not", () => {
      const facts = { ...none, identifiers: [ident({ dls: check({ adminPricePerSqm: 1000 }) })] };
      expect(types(riskFlagsFor({ ...landSale, property_type: "villa" }, facts))).toEqual(["price_below_admin_value"]);
      expect(types(riskFlagsFor({ ...landSale, property_type: "apartment" }, facts))).toEqual([]);
      expect(types(riskFlagsFor({ ...landSale, listing_type: "rent" }, facts))).toEqual([]);
      expect(types(riskFlagsFor({ ...landSale, price: null }, facts))).toEqual([]);
    });

    it("a check in another currency is not compared", () => {
      expect(riskFlagsFor(landSale, { ...none, identifiers: [ident({ dls: check({ currency: "SAR" }) })] })).toEqual([]);
    });
  });
});
