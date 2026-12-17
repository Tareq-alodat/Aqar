import { describe, expect, it } from "vitest";
import { nearMeTarget } from "./countrySwitch";
import { paramsForCountrySwitch, parseMapSearch } from "./schemas/mapSearch";
import { handle } from "./routes/map";

describe("nearMeTarget", () => {
  it("searches here when the location is in the current country", () => {
    expect(nearMeTarget("jo", "jo")).toEqual({ kind: "here" });
    expect(nearMeTarget("JO", "jo")).toEqual({ kind: "here" });
  });
  it("switches to another active country", () => {
    expect(nearMeTarget("kw", "jo")).toEqual({ kind: "switch", country: "kw" });
    expect(nearMeTarget("DE", "eg")).toEqual({ kind: "switch", country: "de" });
  });
  it("is unavailable outside every active country (or an unknown answer)", () => {
    expect(nearMeTarget(null, "jo")).toEqual({ kind: "unavailable" });
    expect(nearMeTarget(undefined, "jo")).toEqual({ kind: "unavailable" });
    expect(nearMeTarget("fr", "jo")).toEqual({ kind: "unavailable" });
  });
});

describe("the country selector's query string", () => {
  const search = new URLSearchParams(
    "lat=31.95&lng=35.91&z=12&type=rent&g=residential&beds=2,3&minPrice=300&maxPrice=600&ppm2Min=1&area=7&aj=1&poly=_p~iF~ps|U_ulLnnqC_mqNvxq`@&near=35.9,31.9&q=pool&sort=price_asc&page=3",
  );
  const next = parseMapSearch(handle.countrySwitchSearch(search)).state;

  it("drops the position, the area, the drawn area, near me, the page and every money filter", () => {
    expect(next.view).toBeUndefined();
    expect(next.poly).toBeUndefined();
    expect(next.near).toBeUndefined();
    expect(next.page).toBe(1);
    expect(next.filters.area).toBeUndefined();
    expect(next.filters.minPrice).toBeUndefined();
    expect(next.filters.maxPrice).toBeUndefined();
    expect(next.filters.ppm2Min).toBeUndefined();
  });
  it("keeps the filters that do not depend on the country", () => {
    expect(next.filters).toMatchObject({ type: "rent", g: "residential", beds: [2, 3] });
    expect(next.q).toBe("pool");
    expect(next.sort).toBe("price_asc");
  });
  it("matches the near-me switch apart from the location", () => {
    const state = parseMapSearch(search).state;
    const near = paramsForCountrySwitch(state);
    near.delete("near");
    near.delete("radius");
    expect(handle.countrySwitchSearch(search).toString()).toBe(near.toString());
  });
});
