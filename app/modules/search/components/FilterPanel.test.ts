import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type * as Kernel from "~/kernel";
import type { SearchFilters } from "~/modules/search/schemas/mapSearch";

// The panel reads the locale from the root loader; the tests give it "en" without a router.
vi.mock("~/kernel", async (orig) => {
  const kernel = await orig<typeof Kernel>();
  return { ...kernel, useLocale: () => "en" as const, useT: () => kernel.getT("en") };
});
const { FilterPanel } = await import("./FilterPanel");

const html = (filters: SearchFilters, layout: "bar" | "sheet" = "bar") =>
  renderToStaticMarkup(createElement(FilterPanel, { filters, areas: [], selectedPath: null, onChange: () => {}, onArea: () => {}, layout }));
/** The pressed state of the chip with this label. */
const pressed = (out: string, label: string) => new RegExp(`aria-pressed="(true|false)"[^>]*>(?:<svg.*?</svg>)?<span>${label}</span>`).exec(out)?.[1];

describe("FilterPanel on the primitives", () => {
  it("every choice is a Chip: type=button with aria-pressed, no raw styled buttons left", () => {
    for (const layout of ["bar", "sheet"] as const) {
      const out = html({}, layout);
      expect(out.match(/<button[^>]*>/g)!.every((b) => b.includes('type="button"')), layout).toBe(true);
      expect(out).not.toContain("hover:border-foreground");
    }
    const sheet = html({}, "sheet");
    for (const label of ["For sale", "For rent", "Exchange", "Residential", "Land"]) expect(pressed(sheet, label), label).toBe("false");
  });

  it("the sheet shows the chosen type, group, beds and price as selected (with the check) and as values", () => {
    const out = html({ type: "sale", g: "residential", beds: [2, 3], minPrice: 50000 }, "sheet");
    expect(pressed(out, "For sale")).toBe("true");
    expect(pressed(out, "For rent")).toBe("false");
    expect(pressed(out, "Residential")).toBe("true");
    expect(pressed(out, "2")).toBe("true");
    expect(pressed(out, "3")).toBe("true");
    expect(pressed(out, "1")).toBe("false");
    expect(out).toContain('value="50000"');
    // A selected chip shows a check, so selection is never told by colour alone.
    expect(out).toContain("data-check");
  });

  it("the bar is one row: a type control, closed panels for price, beds and category, and More filters", () => {
    const out = html({ type: "sale", g: "residential", beds: [2, 3], minPrice: 50000 });
    // Type: a segmented control with icons; the chosen one pressed.
    expect(pressed(out, "For sale")).toBe("true");
    expect(out).toMatch(/aria-pressed="false"[^>]*>All</);
    // Price, beds and category are disclosures (closed), each showing its value and the check.
    const chips = out.match(/<button[^>]*aria-expanded="false"[^>]*>.*?<\/button>/g)!;
    expect(chips.some((c) => c.includes("Price") && c.includes("50K+"))).toBe(true);
    expect(chips.some((c) => c.includes("Bedrooms") && c.includes("2, 3"))).toBe(true);
    expect(chips.some((c) => c.includes("Category") && c.includes("Residential"))).toBe(true);
    expect(out).toContain("data-check");
    // The panels' contents render only when opened.
    expect(out).not.toContain('name="minPrice"');
    expect(out).toContain("More filters");
    expect(out).not.toContain("Show results");
    expect(out).not.toContain("Clear filters"); // reset sits inside "More filters"
  });

  it("More filters counts only the filters behind it", async () => {
    const { countExtraFilters } = await import("./FilterPanel");
    expect(countExtraFilters({ type: "sale", beds: [2], minPrice: 1 })).toBe(0);
    expect(countExtraFilters({ baths: 2, minArea: 100, maxArea: 200, amen: ["parking"], maxAge: 5, area: 7 })).toBe(5);
    expect(countExtraFilters({ amen: [] })).toBe(0);
  });

  it("the property-type chips appear only for a group with several types", () => {
    expect(html({ g: "residential" }, "sheet")).toContain("Apartment");
    expect(html({}, "sheet")).not.toContain("Apartment");
  });

  it("clear-filters shows only when a filter is active; the sheet ends with a primary show-results button", () => {
    expect(html({}, "sheet")).not.toContain("Clear filters");
    const sheet = html({ type: "rent" }, "sheet");
    expect(sheet).toContain("Clear filters");
    expect(sheet).toContain("Show results");
    expect(sheet).toContain("bg-primary");
  });

  it("number boxes and selects use the compact field classes (44 px on mobile, 36 px from md)", () => {
    const out = html({ g: "residential" }, "sheet");
    expect(out).toMatch(/<input[^>]*class="[^"]*h-11[^"]*md:h-9/);
    expect(html({}).includes("<select")).toBe(false); // the bar's selects sit behind "More filters"
  });
});

describe("price per m² and price change in the filters (SPEC §5.7)", () => {
  it("the sheet has the per-m² range next to the price, and the price-change periods (7, 30, 90 days)", () => {
    const out = html({ g: "residential" }, "sheet");
    expect(out).toContain('name="ppm2Min"');
    expect(out).toContain('name="ppm2Max"');
    for (const label of ["Last 7 days", "Last 30 days", "Last 90 days"]) expect(pressed(out, label), label).toBe("false");
    // 30 days is the default period: pc=reduced alone selects it.
    expect(pressed(html({ pc: "reduced" }, "sheet"), "Last 30 days")).toBe("true");
    expect(pressed(html({ pc: "reduced", pcDays: 7 }, "sheet"), "Last 7 days")).toBe("true");
  });

  it("the bar's Price chip shows the per-m² range too; the price change counts under More filters", async () => {
    const out = html({ ppm2Max: 1200 });
    expect(out.match(/<button[^>]*aria-expanded="false"[^>]*>.*?<\/button>/g)!.some((c) => c.includes("Price") && c.includes("0–1.2K/m²"))).toBe(true);
    const { countExtraFilters } = await import("./FilterPanel");
    expect(countExtraFilters({ pc: "reduced", pcDays: 90 })).toBe(1);
    expect(countExtraFilters({ ppm2Min: 100 })).toBe(0);
  });
});

describe("BottomSheet snap points (SPEC §14.3)", () => {
  it("peek 96 px, half 352 px, full", async () => {
    const { SHEET_HALF_PX, SHEET_PEEK_PX, SNAP_HEIGHT } = await import("./BottomSheet");
    expect(SHEET_PEEK_PX).toBe(96);
    expect(SHEET_HALF_PX).toBe(352);
    expect(SNAP_HEIGHT).toEqual({ peek: "96px", half: "352px", full: "100%" });
  });

  it("a drag moves one snap point; a short one stays; the ends hold", async () => {
    const { snapAfterDrag } = await import("./BottomSheet");
    expect(snapAfterDrag("peek", -60)).toBe("half");
    expect(snapAfterDrag("half", -60)).toBe("full");
    expect(snapAfterDrag("full", -200)).toBe("full");
    expect(snapAfterDrag("full", 60)).toBe("half");
    expect(snapAfterDrag("half", 60)).toBe("peek");
    expect(snapAfterDrag("peek", 200)).toBe("peek");
    expect(snapAfterDrag("half", 20)).toBe("half");
    expect(snapAfterDrag("half", -39)).toBe("half");
  });
});
