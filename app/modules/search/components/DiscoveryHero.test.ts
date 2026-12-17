import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HERO_IMAGE, heroImageFor } from "./DiscoveryHero";

describe("heroImageFor", () => {
  it("gives Kuwait, Egypt and Germany their own photograph, in either case", () => {
    expect(heroImageFor("KW")).toBe("/images/hero-kw.webp");
    expect(heroImageFor("eg")).toBe("/images/hero-eg.webp");
    expect(heroImageFor("DE")).toBe("/images/hero-de.webp");
  });

  it("keeps the default for Jordan and countries without one", () => {
    expect(heroImageFor("JO")).toBe(HERO_IMAGE);
    expect(heroImageFor("SA")).toBe(HERO_IMAGE);
  });

  it("points at files that exist in public/", () => {
    for (const c of ["JO", "KW", "EG", "DE"]) expect(existsSync(path.resolve("public", heroImageFor(c).slice(1))), c).toBe(true);
  });
});
