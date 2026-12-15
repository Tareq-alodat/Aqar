import { describe, expect, it } from "vitest";
import type { BBox } from "~/kernel/shared";
import { boundsZoom, classifySearchText, JUMP_ZOOM_LEVELS, viewLeftArea } from "./areaJump";
import type { AreaSuggestion } from "./components/types";

const suggestion = (id: number, nameAr: string, nameEn: string, exact: boolean, level = "area"): AreaSuggestion => ({
  id,
  parentId: null,
  level,
  nameAr,
  nameEn,
  bbox: [35.8, 31.9, 36.0, 32.1],
  parents: [],
  exact,
});

describe("classifySearchText: an area name is a jump, anything else a keyword", () => {
  const abdoun = suggestion(1, "عبدون", "Abdoun", true);

  it("exactly an area's name (Arabic or English) is an area", () => {
    expect(classifySearchText("عبدون", [abdoun])).toEqual({ kind: "area", area: abdoun });
    expect(classifySearchText("abdoun", [abdoun])).toEqual({ kind: "area", area: abdoun });
  });

  it("part of a name, a typo, or a name plus a word is a keyword", () => {
    expect(classifySearchText("عبد", [suggestion(1, "عبدون", "Abdoun", false)])).toEqual({ kind: "keyword", q: "عبد" });
    expect(classifySearchText("عبدون شقق", [suggestion(1, "عبدون", "Abdoun", false)])).toEqual({ kind: "keyword", q: "عبدون شقق" });
    expect(classifySearchText("villa", [])).toEqual({ kind: "keyword", q: "villa" });
  });

  it("with no suggestions (too short, a failed request) it is a keyword", () => {
    expect(classifySearchText("a", [])).toEqual({ kind: "keyword", q: "a" });
  });

  it("ambiguity: area wins, and the first exact one in the suggestion order is taken (a city and its governorate)", () => {
    const governorate = suggestion(10, "عمان", "Amman", true, "governorate");
    const city = suggestion(11, "عمان", "Amman", true, "city");
    expect(classifySearchText("عمان", [governorate, city])).toEqual({ kind: "area", area: governorate });
    // A longer name that merely contains it comes after in the list and is not exact.
    const other = suggestion(12, "عمان الجديدة", "New Amman", false);
    expect(classifySearchText("عمان", [other, city])).toEqual({ kind: "area", area: city });
  });
});

describe("viewLeftArea: the area of a jump is dropped only when the view leaves it", () => {
  // Amman-sized: about 0.5° wide.
  const bbox: BBox = [35.7, 31.8, 36.2, 32.2];
  const fit = boundsZoom(bbox);

  it("fits an area-sized view at a sensible zoom", () => {
    expect(fit).toBeGreaterThan(9);
    expect(fit).toBeLessThan(11);
  });

  it("a view centred inside, at the fit zoom or zoomed in, keeps the area", () => {
    expect(viewLeftArea({ lng: 35.95, lat: 32.0, zoom: fit }, bbox)).toBe(false);
    expect(viewLeftArea({ lng: 35.95, lat: 32.0, zoom: fit + 4 }, bbox)).toBe(false);
  });

  it("panning a little inside the area keeps it, also near the edge", () => {
    expect(viewLeftArea({ lng: 35.72, lat: 31.82, zoom: fit }, bbox)).toBe(false);
    expect(viewLeftArea({ lng: 36.19, lat: 32.19, zoom: fit + 1 }, bbox)).toBe(false);
  });

  it("zooming out one or two levels keeps it, more than two drops it", () => {
    expect(viewLeftArea({ lng: 35.95, lat: 32.0, zoom: fit - 1 }, bbox)).toBe(false);
    expect(viewLeftArea({ lng: 35.95, lat: 32.0, zoom: fit - JUMP_ZOOM_LEVELS }, bbox)).toBe(false);
    expect(viewLeftArea({ lng: 35.95, lat: 32.0, zoom: fit - JUMP_ZOOM_LEVELS - 0.1 }, bbox)).toBe(true);
  });

  it("a centre outside the bounds drops it, in each direction", () => {
    for (const [lng, lat] of [[35.6, 32.0], [36.3, 32.0], [35.95, 31.7], [35.95, 32.3]]) {
      expect(viewLeftArea({ lng: lng!, lat: lat!, zoom: fit + 2 }, bbox), `${lng},${lat}`).toBe(true);
    }
  });

  it("a jump that landed below the typical fit (a short map) counts the tolerance from where it landed", () => {
    const landed = fit - 2.2;
    expect(viewLeftArea({ lng: 35.95, lat: 32.0, zoom: landed }, bbox)).toBe(true);
    expect(viewLeftArea({ lng: 35.95, lat: 32.0, zoom: landed }, bbox, landed)).toBe(false);
    expect(viewLeftArea({ lng: 35.96, lat: 32.01, zoom: landed }, bbox, landed)).toBe(false);
    expect(viewLeftArea({ lng: 35.95, lat: 32.0, zoom: landed - JUMP_ZOOM_LEVELS - 0.1 }, bbox, landed)).toBe(true);
    expect(viewLeftArea({ lng: 35.6, lat: 32.0, zoom: landed }, bbox, landed)).toBe(true);
    // Landing zoomed in never raises the bar above the area's own fit.
    expect(viewLeftArea({ lng: 35.95, lat: 32.0, zoom: fit - 1 }, bbox, fit + 3)).toBe(false);
  });

  it("a country-sized area tolerates a much lower zoom than a neighbourhood", () => {
    const country: BBox = [34.9, 29.1, 39.4, 33.4];
    expect(boundsZoom(country)).toBeLessThan(boundsZoom(bbox));
    expect(viewLeftArea({ lng: 36.5, lat: 31.5, zoom: boundsZoom(country) - 1 }, country)).toBe(false);
  });
});
