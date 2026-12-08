import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type * as Kernel from "~/kernel";

// The step reads the locale from the root loader; the tests give it "en" without a router.
vi.mock("~/kernel", async (orig) => {
  const kernel = await orig<typeof Kernel>();
  return { ...kernel, useLocale: () => "en" as const, useT: () => kernel.getT("en") };
});
const { TypeChoices } = await import("./StepType");
const { field, fieldClasses, selectField, textareaField, primaryButton, secondaryButton } = await import("./types");

const html = (value?: Parameters<typeof TypeChoices>[0]["value"]) => renderToStaticMarkup(createElement(TypeChoices, { value }));
/** The option card (label) that wraps the radio with this name and value. */
const card = (out: string, name: string, value: string) => new RegExp(`<label class="([^"]*)">((?:(?!<label).)*?)<input type="radio"(?=[^>]*name="${name}")(?=[^>]*value="${value}")`).exec(out);

describe("the type step's option cards on the primitives", () => {
  it("keeps every radio name and value (the plain-form fallback and the e2e labels)", () => {
    const out = html();
    for (const name of ["propertyGroup", "propertyType", "listingType"]) expect(out).toContain(`name="${name}"`);
    expect(out).toContain('value="apartment"');
    expect(out).toContain('value="sale"');
    expect(out).toContain(">Residential<");
  });

  it("a chosen option shows the tint and a check; the others do not", () => {
    const out = html({ propertyType: "apartment", listingType: "sale" });
    const chosen = card(out, "propertyType", "apartment")!;
    expect(chosen[1]).toContain("bg-primary-tint");
    expect(chosen[2]).toContain("data-check");
    const other = card(out, "propertyType", "villa")!;
    expect(other[1]).not.toContain("bg-primary-tint");
    expect(other[2]).not.toContain("data-check");
    // No solid-primary fill any more: selection is tint + check + border.
    expect(chosen[1]).not.toContain("bg-primary ");
    expect(chosen[1]).toContain("min-h-11");
  });

  it("rent shows the period choices; sale does not", () => {
    expect(html({ propertyType: "apartment", listingType: "rent" })).toContain('name="rentPeriod"');
    expect(html({ propertyType: "apartment", listingType: "sale" })).not.toContain('name="rentPeriod"');
  });
});

describe("the wizard's shared control classes", () => {
  it("text inputs, selects and textareas come from the input primitive (token border, 12 px radius, ring focus)", () => {
    for (const c of [field, selectField, textareaField]) {
      expect(c).toContain("border-input-border");
      expect(c).toContain("rounded-aq-md");
      expect(c).toContain("focus:border-ring");
      expect(c).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    }
    expect(field).toContain("h-11.5");
    // A textarea grows with its rows: no fixed height.
    expect(textareaField).not.toContain("h-11.5");
    expect(textareaField).toContain("min-h-24");
  });

  it("an invalid field swaps the border to the error token", () => {
    expect(fieldClasses(true)).toContain("border-error");
    expect(fieldClasses(true)).not.toContain("border-input-border");
    expect(fieldClasses(false, "text-start")).toContain("text-start");
  });

  it("link-styled buttons are the Button primitive's classes", () => {
    expect(primaryButton).toContain("bg-primary text-on-primary");
    expect(secondaryButton).toContain("border-input-border");
    expect(primaryButton).toContain("h-11");
  });
});
