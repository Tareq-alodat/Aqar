import { describe, expect, it } from "vitest";
import { pagePlaceCountry } from "./usePageCountry";

describe("the page's country for site-wide map links", () => {
  it("prefers the URL's country segment", () => {
    expect(pagePlaceCountry("kw", [{ pageCountry: "jo" }])).toBe("kw");
  });
  it("else the deepest loader's pageCountry (a listing's market)", () => {
    expect(pagePlaceCountry(undefined, [undefined, { pageCountry: "jo" }, { pageCountry: "kw" }])).toBe("kw");
  });
  it("falls back to the default market when no country is known", () => {
    expect(pagePlaceCountry(undefined, [undefined, { other: 1 }])).toBe("jo");
    expect(pagePlaceCountry("zz", [{ pageCountry: "zz" }])).toBe("jo");
  });
});
