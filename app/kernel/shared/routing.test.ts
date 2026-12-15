import { describe, expect, it } from "vitest";
import { SITE_COUNTRIES, toCountryCode } from "./countries";
import { canonicalSearch, dirFor, localeFromPathname, switchLocalePath } from "./locales";
import { mapParamsSchema } from "./schemas/routeParams";

describe("mapParamsSchema (/:lang/:country/map)", () => {
  it.each([
    ["ar", "jo"],
    ["en", "jo"],
    ["ar", "sa"], // a supported country: whether it is active is the database's (the map loader 404s an inactive one)
  ])("accepts lang=%s country=%s", (lang, country) => {
    expect(mapParamsSchema.safeParse({ lang, country }).success).toBe(true);
  });

  it.each([
    ["fr", "jo"], // unknown locale
    ["ar", "JO"], // URL segments are lowercase
    ["ar", "xx"],
    ["ar", undefined],
  ])("rejects lang=%s country=%s", (lang, country) => {
    expect(mapParamsSchema.safeParse({ lang, country }).success).toBe(false);
  });

  it("the supported countries are the seeded ones; activation is a database setting", () => {
    expect(SITE_COUNTRIES).toEqual(["jo", "sa", "kw", "ae", "eg", "de"]);
    expect(toCountryCode("jo")).toBe("JO");
  });
});

describe("locale helpers", () => {
  it("maps locale to text direction", () => {
    expect(dirFor("ar")).toBe("rtl");
    expect(dirFor("en")).toBe("ltr");
  });

  it("reads the locale from the path, defaulting to Arabic", () => {
    expect(localeFromPathname("/en/jo/map")).toBe("en");
    expect(localeFromPathname("/ar/jo/map")).toBe("ar");
    expect(localeFromPathname("/")).toBe("ar");
    expect(localeFromPathname("/fr/jo/map")).toBe("ar");
  });

  it("swaps the locale segment and keeps the rest of the path", () => {
    expect(switchLocalePath("/ar/jo/map", "en")).toBe("/en/jo/map");
    expect(switchLocalePath("/en/jo/map", "ar")).toBe("/ar/jo/map");
    expect(switchLocalePath("/", "en")).toBe("/en");
    expect(switchLocalePath("/unknown", "en")).toBe("/en/unknown");
  });
});

describe("canonicalSearch", () => {
  it("encodes a hand-typed query the same way on the server and in the browser", () => {
    expect(canonicalSearch("?near=48.039,29.34&beds=2,3")).toBe("?near=48.039%2C29.34&beds=2%2C3");
    expect(canonicalSearch("?near=48.039%2C29.34&beds=2%2C3")).toBe("?near=48.039%2C29.34&beds=2%2C3");
    expect(canonicalSearch("")).toBe("");
    expect(canonicalSearch("?")).toBe("");
  });
});
