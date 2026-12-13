import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { useMapUi } from "../mapUiStore";

/**
 * The building card is no bigger than any other result card (SPEC §5.4, §14.4: size is a form of prominence).
 * Same photo ratio, same card shell, no wider grid cell; the units open only on a user action.
 */
const ROOT = path.resolve(import.meta.dirname, "../../../..");
const read = (f: string) => readFileSync(path.join(ROOT, f), "utf8");
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const classes = read("app/kernel/components/ui/classes.ts");
const card = read("app/modules/listings/components/listing/ListingCard.tsx");
const building = read("app/modules/search/components/Building.tsx");
const list = read("app/modules/search/components/ResultsList.tsx");
const cardPart = building.slice(building.indexOf("export function BuildingCard"));

describe("the building card has the size of a normal card", () => {
  it("both cards take their shell, image and text classes from the same helpers", () => {
    for (const helper of ["propertyCardClasses(", "CARD_IMAGE", "CARD_BODY", "CARD_PRICE", "CARD_TITLE", "CARD_META", "CARD_FOOTER"]) {
      expect(card, `ListingCard uses ${helper}`).toContain(helper);
      expect(cardPart, `BuildingCard uses ${helper}`).toContain(helper);
    }
    // The shell itself is fixed: 170 px high (150 px image + 10 px padding), radius 16, horizontal.
    expect(classes).toMatch(/CARD_HEIGHT = "h-42\.5"/);
    expect(classes).toMatch(/CARD_IMAGE = "[^"]*\bsize-37\.5\b/);
    expect(classes).toContain("rounded-aq-lg");
    expect(classes).toContain("p-2.5");
  });

  it("adds no size, height or width class of its own (neither card, nor the list cell)", () => {
    expect(list).not.toMatch(/col-span/);
    for (const [name, src] of [["BuildingCard", cardPart], ["ListingCard", card]] as const) {
      expect(code(src), `${name} sets no size of its own`).not.toMatch(/\b(?:h|w|min-h|max-h|min-w|max-w)-(?:[1-9]|\[|full|screen)|aspect-|\bsize-(?:3[0-9]|[4-9]\d)\b|scale-|-translate-y/);
    }
  });

  it("is told apart by shape and one badge: a stack layer on the logical inline end, the unit count only (no price), no new colours", () => {
    expect(cardPart).toContain("data-building-stack");
    expect(cardPart).toMatch(/-end-1\.5/);
    expect(cardPart).not.toMatch(/\b(?:left|right|pl|pr|ml|mr)-|-(?:left|right)\b|translate-x/);
    expect(cardPart).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:bg|text|border)-(?:red|blue|green|amber|yellow|orange|purple|pink)-/i);
    // The footer badge shows the count only; the price stays in the body, in ink.
    const badge = cardPart.slice(cardPart.indexOf("<Badge"), cardPart.indexOf("</Badge>"));
    expect(badge).toContain("{count}");
    expect(badge).not.toMatch(/price|shortPrice|minPrice|building\.from/i);
    expect(cardPart).toContain("CARD_PRICE");
    expect(classes).toContain("text-price font-bold text-foreground");
    expect(cardPart.match(/<Badge\b/g)).toHaveLength(1);
  });
});

describe("expanding a building is user-triggered only", () => {
  beforeEach(() => useMapUi.setState({ expandedGroupId: null }));

  it("starts collapsed and a card never opens itself", () => {
    expect(useMapUi.getState().expandedGroupId).toBeNull();
    expect(cardPart).not.toMatch(/useState\(\s*true/);
    expect(cardPart).not.toMatch(/setExpandedGroup|useEffect/);
  });

  it("the toggle opens, a second click closes, another card replaces it", () => {
    const { toggleExpanded } = useMapUi.getState();
    toggleExpanded("a");
    expect(useMapUi.getState().expandedGroupId).toBe("a");
    toggleExpanded("a");
    expect(useMapUi.getState().expandedGroupId).toBeNull();
    toggleExpanded("a");
    toggleExpanded("b");
    expect(useMapUi.getState().expandedGroupId).toBe("b");
  });

  it("a reload of the list closes it; only a pin click or the toggle opens one", () => {
    expect(list).toMatch(/setExpandedGroup\(null\);\s*\}, \[listings\]\)/);
    const callers = ["app/modules/search/routes/map.tsx", "app/modules/search/components/ResultsList.tsx", "app/modules/search/components/useMapSearch.ts", "app/modules/search/components/MapView.tsx"]
      .filter((f) => /setExpandedGroup\((?!null)/.test(read(f)));
    expect(callers).toEqual(["app/modules/search/routes/map.tsx"]);
  });
});

describe("the price-reduced tag (SPEC §5.7)", () => {
  it("is one muted line in the card's spare height: never coloured, never a badge or ribbon, and the card keeps its size", () => {
    const start = card.indexOf("data-price-drop");
    const tag = card.slice(start, card.indexOf("</p>", start));
    expect(tag).toContain("text-muted");
    expect(tag).toContain("truncate");
    expect(tag).not.toMatch(/text-(?:error|success|primary|accent|type-)|bg-|Badge|ribbon/);
    // The card's fixed height (CARD_HEIGHT) is unchanged by the tag: no size class of its own (checked above too).
    expect(tag).not.toMatch(/\b(?:h|min-h)-/);
  });
});
