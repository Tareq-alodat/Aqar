import { describe, expect, it } from "vitest";
import { toCountrySlug } from "~/kernel/shared";
import { areaMapHref, listingMapHref } from "./listingLinks";

// Abdullah Al-Mubarak (Farwaniya, Kuwait) and Abdoun (Amman, Jordan): rough boxes are enough for the links.
const kuwaitArea = { id: 9001, bbox: [47.88, 29.26, 47.93, 29.3] as [number, number, number, number] };
const jordanArea = { id: 12, bbox: [35.86, 31.94, 35.9, 31.96] as [number, number, number, number] };

describe("listing page links use the listing's own country", () => {
  it("a Kuwait listing's area and map links open /kw/", () => {
    const country = toCountrySlug("KW")!;
    expect(areaMapHref("ar", country, kuwaitArea)).toMatch(/^\/ar\/kw\/map\?area=9001&/);
    expect(listingMapHref("ar", country, { lat: 29.28, lng: 47.9 })).toBe("/ar/kw/map?lat=29.28&lng=47.9&z=15");
    expect(listingMapHref("en", country, null)).toBe("/en/kw/map");
  });

  it("a Jordan listing's area and map links open /jo/", () => {
    const country = toCountrySlug("JO ")!;
    expect(areaMapHref("en", country, jordanArea)).toMatch(/^\/en\/jo\/map\?area=12&/);
    expect(listingMapHref("ar", country, { lat: 31.95, lng: 35.88 }, 17)).toBe("/ar/jo/map?lat=31.95&lng=35.88&z=17");
  });

  it("a country code the site does not support has no slug", () => {
    expect(toCountrySlug("XX")).toBeNull();
    expect(toCountrySlug(undefined)).toBeNull();
  });
});
