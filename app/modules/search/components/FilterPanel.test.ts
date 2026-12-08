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
    const out = html({});
    expect(out).toContain('type="button"');
    expect(out.match(/<button[^>]*>/g)!.every((b) => b.includes('type="button"'))).toBe(true);
    expect(out).not.toContain("hover:border-foreground");
    for (const label of ["For sale", "For rent", "Exchange", "Residential", "Land"]) expect(pressed(out, label), label).toBe("false");
  });

  it("the chosen type, group, beds and price show as selected (with the check) and as values", () => {
    const out = html({ type: "sale", g: "residential", beds: [2, 3], minPrice: 50000 });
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

  it("the property-type chips appear only for a group with several types", () => {
    expect(html({ g: "residential" })).toContain("Apartment");
    expect(html({})).not.toContain("Apartment");
  });

  it("clear-filters shows only when a filter is active; the sheet ends with a primary show-results button", () => {
    expect(html({})).not.toContain("Clear filters");
    expect(html({ type: "rent" })).toContain("Clear filters");
    const sheet = html({ type: "rent" }, "sheet");
    expect(sheet).toContain("Show results");
    expect(sheet).toContain("bg-primary");
    expect(html({}, "bar")).not.toContain("Show results");
  });

  it("number boxes and selects use the compact field classes (44 px on mobile, 36 px from md)", () => {
    const out = html({ g: "residential" });
    expect(out).toMatch(/<input[^>]*class="[^"]*h-11[^"]*md:h-9/);
    expect(html({}).includes("<select")).toBe(false); // the extra selects sit behind "More filters"
  });
});
