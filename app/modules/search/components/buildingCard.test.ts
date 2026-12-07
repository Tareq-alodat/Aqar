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
const card = read("app/modules/listings/components/listing/ListingCard.tsx");
const building = read("app/modules/search/components/Building.tsx");
const list = read("app/modules/search/components/ResultsList.tsx");
const cardPart = building.slice(building.indexOf("export function BuildingCard"));

describe("the building card has the size of a normal card", () => {
  it("uses the same photo size and card shell as the listing card", () => {
    for (const cls of ["aspect-[4/3]", "w-full", "flex-col", "overflow-hidden", "rounded-xl", "border", "bg-card", "shadow-card", "p-3", "gap-1", "text-lg font-bold text-foreground", "text-sm font-semibold", "text-xs text-muted"]) {
      expect(card, `ListingCard has ${cls}`).toContain(cls);
      expect(cardPart, `BuildingCard has ${cls}`).toContain(cls);
    }
  });

  it("sits in a one-column grid cell like the others (no col-span in the list)", () => {
    expect(list).not.toMatch(/col-span/);
    expect(cardPart).not.toMatch(/col-span|aspect-\[(?!4\/3)|h-\d|min-h-|max-h-/);
  });

  it("is told apart by shape: a stack layer on the logical inline end, no physical direction, no new colours", () => {
    expect(cardPart).toContain("data-building-stack");
    expect(cardPart).toMatch(/-end-1\.5/);
    expect(cardPart).not.toMatch(/\b(?:left|right|pl|pr|ml|mr)-|-(?:left|right)\b|translate-x/);
    expect(cardPart).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:bg|text|border)-(?:red|blue|green|amber|yellow|orange|purple|pink)-/i);
    // Prices stay ink.
    expect(cardPart).toContain("text-lg font-bold text-foreground");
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
