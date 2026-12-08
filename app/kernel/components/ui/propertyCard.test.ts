import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CARD_HEIGHT, CARD_IMAGE, propertyCardClasses } from "./classes";

/**
 * The property card (SPEC §14.3, §14.4): one size for every listing, and nothing that makes a listing look
 * promoted. Size is a form of prominence, so it is guarded like the search ranking.
 */
const ROOT = path.resolve(import.meta.dirname, "../../../..");
const read = (f: string) => readFileSync(path.join(ROOT, f), "utf8");
/** The code without comments (the comments say what is forbidden). */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const classesSrc = read("app/kernel/components/ui/classes.ts");
const cardSection = classesSrc.slice(classesSrc.indexOf("export const CARD_HEIGHT"));
const BADGE_SECTION = classesSrc.slice(classesSrc.indexOf("export type BadgeTone"), classesSrc.indexOf("export type StatusTone"));

const FILES = {
  "ListingCard.tsx": read("app/modules/listings/components/listing/ListingCard.tsx"),
  "Building.tsx (BuildingCard)": (() => {
    const b = read("app/modules/search/components/Building.tsx");
    return b.slice(b.indexOf("export function BuildingCard"));
  })(),
  "PropertyCardSkeleton.tsx": read("app/kernel/components/ui/PropertyCardSkeleton.tsx"),
  "Badge.tsx": read("app/kernel/components/ui/Badge.tsx"),
  "card classes": cardSection,
  "badge classes": BADGE_SECTION,
};
// Words and effects that single a listing out (§14.4): ribbons, gold, glow, scale-up, motion, featured states.
const FORBIDDEN = /ribbon|gold|glow|featured|promot|boost|sponsor|premium|\bscale-|-translate-|translate-y|animate-|drop-shadow|ring-offset|shadow-lg|shadow-xl|shadow-2xl|bg-linear|\bfrom-|\bto-/i;

describe("card and badge components never single a listing out", () => {
  for (const [name, src] of Object.entries(FILES)) {
    it(`${name} has no ribbon, gold, glow, scale-up or featured styling`, () => {
      // The no-photo gradient lives in ListingCard's own TYPE_GRADIENT (the type's colour, same for all); everything else is checked.
      const body = code(name === "ListingCard.tsx" ? src.slice(src.indexOf("export function PriceText")) : src);
      expect(body).not.toMatch(FORBIDDEN);
    });
  }
});

const px = (cls: string) => Number(/(?:^|\s)(?:h|size|p)-(\d+(?:\.\d+)?)(?:\s|$|")/.exec(cls)![1]) * 4;

describe("every card has the same size", () => {
  it("the height is fixed and equals the 150 px image plus 10 px padding on both sides", () => {
    expect(CARD_HEIGHT).toBe("h-42.5");
    expect(px(CARD_HEIGHT)).toBe(170);
    expect(px(CARD_IMAGE.replace("relative ", ""))).toBe(150);
    expect(/\bp-2\.5\b/.test(propertyCardClasses(false))).toBe(true);
    expect(px(CARD_HEIGHT)).toBe(px(CARD_IMAGE.replace("relative ", "")) + 2 * 10);
  });

  it("the size classes do not depend on the state (selected or not) or on the listing", () => {
    const sizeOf = (c: string) => c.split(/\s+/).filter((x) => /^(?:h|w|p|gap|size|min-h|max-h)-/.test(x)).sort();
    expect(sizeOf(propertyCardClasses(true))).toEqual(sizeOf(propertyCardClasses(false)));
    expect(sizeOf(propertyCardClasses(false))).toContain(CARD_HEIGHT);
    expect(propertyCardClasses(false)).toContain("rounded-aq-lg");
    expect(propertyCardClasses(true)).toContain("border-primary");
  });

  it("the card is one column wide in the lists and never spans more", () => {
    expect(read("app/modules/search/components/ResultsList.tsx")).toContain("grid-cols-1");
    expect(read("app/modules/search/components/ResultsList.tsx")).not.toMatch(/col-span|grid-cols-2/);
  });

  it("a footer shows at most two badges", () => {
    const card = FILES["ListingCard.tsx"];
    const footer = card.slice(card.indexOf("<div className={CARD_FOOTER}>"));
    expect(footer.slice(0, footer.indexOf("</article>")).match(/<Badge\b/g)).toHaveLength(2);
  });
});
