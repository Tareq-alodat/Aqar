import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Home } from "lucide-react";
import { describe, expect, it } from "vitest";
import { Badge, StatusDot } from "./Badge";
import { Button } from "./Button";
import { Chip, Segmented } from "./Chip";
import { BADGE_TONE, BUTTON_SIZE, BUTTON_VARIANT, buttonClasses, chipClasses, FOCUS_RING, iconButtonClasses, inputClasses, optionCardClasses, selectClasses, textButtonClasses } from "./classes";
import { MemoryRouter } from "react-router";
import { IconButton, TextButton } from "./Button";
import { Menu, MenuLabel } from "./Menu";
import { Skeleton } from "./Skeleton";
import { TextField } from "./TextField";

/**
 * The UI-1 primitives (SPEC §14.3): sizes, variants, focus ring, mirroring and neutrality. They render to static
 * markup, so the checks are on what a browser gets.
 */
const DIR = path.resolve(import.meta.dirname);
const ROOT = path.resolve(DIR, "../../../..");
const SOURCES = readdirSync(DIR).filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts") && f !== "PhoneField.tsx" && f !== "ThemeToggle.tsx");
const source = (f: string) => readFileSync(path.join(DIR, f), "utf8");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe("Button", () => {
  it("has the heights 36 / 44 / 52, and never below 44 on mobile", () => {
    expect(BUTTON_SIZE.sm).toMatch(/\bh-11\b.*\bmd:h-9\b/); // 44 on mobile, 36 from md
    expect(BUTTON_SIZE.md).toMatch(/\bh-11\b/);
    expect(BUTTON_SIZE.lg).toMatch(/\bh-13\b/);
    for (const size of ["sm", "md", "lg"] as const) expect(buttonClasses({ size })).toContain("rounded-aq-md");
  });

  it("has the variants, each with its token fill and text colour", () => {
    expect(Object.keys(BUTTON_VARIANT).sort()).toEqual(["accent", "danger", "ghost", "primary", "secondary", "success"]);
    expect(BUTTON_VARIANT.primary).toContain("bg-primary text-on-primary hover:bg-primary-hover");
    expect(BUTTON_VARIANT.accent).toContain("bg-accent text-on-accent");
    expect(BUTTON_VARIANT.secondary).toContain("border-input-border");
    expect(BUTTON_VARIANT.danger).toContain("text-on-primary");
  });

  it("shows the focus ring and presses 1 px", () => {
    expect(html(createElement(Button, null, "x"))).toContain("focus-visible:ring-2 focus-visible:ring-ring");
    expect(buttonClasses()).toContain("active:translate-y-px");
    expect(FOCUS_RING).toContain("focus-visible:ring-ring");
  });

  it("loading: a spinner replaces the label, the label stays for the width, busy and disabled", () => {
    const out = html(createElement(Button, { loading: true }, "Save"));
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain("disabled");
    expect(out).toContain("data-spinner");
    expect(out).toMatch(/class="[^"]*\binvisible\b[^"]*">Save/);
    expect(out).toContain("size-4"); // 16 px
    expect(html(createElement(Button, null, "Save"))).not.toContain("data-spinner");
  });

  it("is type=button unless told otherwise", () => {
    expect(html(createElement(Button, null, "x"))).toContain('type="button"');
    expect(html(createElement(Button, { type: "submit" }, "x"))).toContain('type="submit"');
  });

  it("amber (accent) is not a page button: since the warm direction the variant appears only on the kit page", () => {
    const users: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.tsx$/.test(e.name) && /variant=["']accent["']/.test(readFileSync(p, "utf8"))) users.push(path.relative(ROOT, p).split(path.sep).join("/"));
      }
    };
    walk(path.join(ROOT, "app"));
    expect(users).toEqual(["app/kernel/routes/dev-ui.tsx"]);
  });
});

describe("Chip and Segmented", () => {
  it("a selected chip shows a check and a tint, with aria-pressed", () => {
    const on = html(createElement(Chip, { selected: true }, "For sale"));
    expect(on).toContain('aria-pressed="true"');
    expect(on).toContain("data-check");
    expect(on).toContain("bg-primary-tint text-primary-text");
    const off = html(createElement(Chip, null, "For sale"));
    expect(off).toContain('aria-pressed="false"');
    expect(off).not.toContain("data-check");
  });

  it("shows a chosen value after the label and has the focus ring", () => {
    const out = html(createElement(Chip, { selected: true, value: "3+" }, "Beds"));
    expect(out).toMatch(/Beds<\/span><span[^>]*>3\+/);
    expect(chipClasses(false)).toContain("focus-visible:ring-ring");
  });

  it("the segmented control marks the selected segment with a check, weight and a raised fill", () => {
    const out = html(createElement(Segmented, { label: "Type", value: "rent", onChange: () => undefined, options: [{ value: "sale", label: "Sale" }, { value: "rent", label: "Rent" }] }));
    expect(out).toContain('role="group"');
    expect(out.match(/data-check/g)).toHaveLength(1);
    expect(out).toMatch(/aria-pressed="true"[^>]*class="[^"]*bg-card font-semibold[^"]*shadow-sm/);
  });
});

describe("Badge and StatusDot", () => {
  it("a badge has an icon and a label; every tone uses a theme tint", () => {
    const out = html(createElement(Badge, { icon: Home, tone: "primary" }, "For sale"));
    expect(out).toContain("<svg");
    expect(out).toContain("For sale");
    for (const tone of Object.values(BADGE_TONE)) expect(tone).toMatch(/^bg-(surface|primary-tint|secondary-tint|success-tint|accent-tint) text-/);
  });

  it("status is a dot plus text, never the dot alone", () => {
    const out = html(createElement(StatusDot, { tone: "success" }, "Published"));
    expect(out).toContain("data-dot");
    expect(out).toContain("bg-success");
    expect(out).toContain("Published");
    expect(out).toMatch(/aria-hidden="true"[^>]*data-dot/);
  });
});

describe("Skeleton", () => {
  it("is hidden from assistive technology and uses the shimmer class", () => {
    expect(html(createElement(Skeleton, { className: "h-4 w-20" }))).toMatch(/aria-hidden="true" class="aqar-skeleton rounded-aq-sm h-4 w-20"/);
  });

  it("shimmers 1.4 s linear between sk1 and sk2, reversed in RTL, and stops under reduced motion", () => {
    const css = readFileSync(path.join(ROOT, "app/app.css"), "utf8");
    const rule = css.match(/\.aqar-skeleton\s*\{([^}]*)\}/)![1]!;
    expect(rule).toContain("var(--aqar-sk1)");
    expect(rule).toContain("var(--aqar-sk2)");
    expect(rule).toMatch(/animation:\s*aqar-shimmer 1\.4s linear infinite/);
    expect(css).toMatch(/\[dir="rtl"\]\s*\.aqar-skeleton\s*\{[^}]*animation-direction:\s*reverse/);
    const reduced = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.aqar-skeleton\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(reduced).toMatch(/animation:\s*none/);
  });
});

describe("TextField", () => {
  it("is 46 px, radius 12, 1.5 px input-border, and halo and ring on focus", () => {
    const c = inputClasses(false);
    expect(c).toContain("h-11.5");
    expect(c).toContain("rounded-aq-md");
    expect(c).toContain("border-[1.5px]");
    expect(c).toContain("border-input-border");
    expect(c).toContain("focus:border-ring focus:ring-[3px] focus:ring-ring/28");
  });

  it("an error shows the error border, an icon and the text, linked with aria-describedby", () => {
    const out = html(createElement(TextField, { label: "Email", name: "email", error: "Enter a valid email" }));
    expect(out).toContain("border-error");
    expect(out).not.toContain("border-input-border");
    expect(out).toContain("<svg");
    expect(out).toContain("Enter a valid email");
    expect(out).toContain('aria-invalid="true"');
    expect(out).toMatch(/aria-describedby="[^"]+-error"/);
  });
});

describe("every primitive", () => {
  it.each(SOURCES)("%s: logical direction only, tokens only, no featured look", (f) => {
    const code = source(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    expect(code, "physical direction").not.toMatch(/["'\s](?:p[lr]|m[lr]|left|right|text-left|text-right|border-[lr]|rounded-[lr]|rounded-t[lr]|rounded-b[lr])-/);
    expect(code, "hex colours").not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(code, "Tailwind palette colours").not.toMatch(/\b(?:bg|text|border|ring)-(?:red|blue|green|yellow|orange|purple|pink|gray|slate|zinc|amber|emerald|sky|indigo)-\d/);
    expect(code, "prominence").not.toMatch(/featured|promoted|boosted|sponsored|ribbon|gold|glow/i);
    expect(code, "arbitrary px spacing").not.toMatch(/\b(?:p|px|py|ps|pe|pt|pb|m|mx|my|ms|me|mt|mb|gap|space-[xy])-\[[\d.]+px\]/);
  });
});

describe("Western digits (0-9) only", () => {
  const EASTERN = /[٠-٩۰-۹]/;

  it("no primitive source or the kit page contains Eastern Arabic-Indic digits", () => {
    for (const file of [...SOURCES.map((f) => path.join(DIR, f)), path.join(ROOT, "app/kernel/routes/dev-ui.tsx")]) {
      expect(EASTERN.test(readFileSync(file, "utf8")), path.relative(ROOT, file)).toBe(false);
    }
  });

  it("the kit page renders no Eastern digits, in either direction", async () => {
    const { default: DevUiKit } = await import("../../routes/dev-ui");
    const out = renderToStaticMarkup(createElement(DevUiKit));
    expect(out).toContain("صغير 36");
    expect(EASTERN.test(out)).toBe(false);
  });
});

describe("UI-1d additions: IconButton, TextButton, pill, compact fields", () => {
  it("IconButton always carries its name and tooltip, is 44 px on mobile and 36 px from md, and focuses with the ring", () => {
    const out = html(createElement(IconButton, { label: "Close" }, "x"));
    expect(out).toContain('aria-label="Close"');
    expect(out).toContain('title="Close"');
    expect(out).toContain('type="button"');
    expect(out).toContain("size-11 md:size-9");
    expect(out).toContain("focus-visible:ring-2");
    expect(iconButtonClasses({ size: "xs" })).toContain("size-6");
    expect(iconButtonClasses({ tone: "onPrimary" })).toContain("text-on-primary");
    // The map's control rail: 44 px on phones, 40 px above 680 px, on a card.
    expect(iconButtonClasses({ size: "rail", tone: "onMap" })).toContain("size-11 min-[681px]:size-10");
    expect(iconButtonClasses({ tone: "onMap" })).toContain("bg-card");
  });

  it("the onHeader tone is white on the navy bar with a white ring (the petrol ring would not reach 3:1 there)", () => {
    const c = iconButtonClasses({ tone: "onHeader" });
    expect(c).toContain("text-on-header hover:bg-on-header/10");
    expect(c).toContain("focus-visible:ring-on-header");
    expect(c).not.toContain("focus-visible:ring-ring");
    expect(c).toContain("size-11 md:size-9");
  });

  it("Menu: one icon button with a name, collapsed, tied to its panel; closed it renders no panel", () => {
    const out = html(createElement(MemoryRouter, null, createElement(Menu, { label: "Menu", icon: Home, tone: "onHeader", children: createElement(MenuLabel, null, "x") })));
    expect(out).toContain('aria-label="Menu"');
    expect(out).toContain('aria-expanded="false"');
    expect(out).toMatch(/aria-controls="[^"]+"/);
    expect(out).toContain("size-11 md:size-9");
    expect(out).not.toContain("<ul");
  });

  it("TextButton reads as a link and keeps the ring", () => {
    const out = html(createElement(TextButton, { tone: "muted", size: "xs" }, "Show"));
    expect(out).toContain("hover:underline");
    expect(out).toContain("text-xs");
    expect(out).toContain("text-muted");
    expect(textButtonClasses()).toContain("text-primary-text");
  });

  it("a pill button is fully rounded and never also has the 12 px radius", () => {
    expect(buttonClasses({ pill: true })).toContain("rounded-full");
    expect(buttonClasses({ pill: true })).not.toContain("rounded-aq-md");
    expect(buttonClasses()).toContain("rounded-aq-md");
  });

  it("the compact fields are 44 px on mobile and 36 px (select) or 40 px (search pill) from md; the default input is unchanged", () => {
    expect(selectClasses()).toMatch(/h-11 .*md:h-9/);
    expect(inputClasses(false, undefined, "pill")).toMatch(/h-11 w-full rounded-full .*md:h-10/);
    expect(inputClasses(false)).toContain("h-11.5");
    expect(selectClasses()).not.toContain("h-11.5");
  });

  it("success (WhatsApp) uses the success token only", () => {
    expect(BUTTON_VARIANT.success).toBe("bg-success text-on-primary hover:opacity-90");
  });
});

describe("UI-1d-ii additions: option card, textarea size, danger text button", () => {
  it("an option card is 44 px high at least; selected = tint + border, not a solid fill", () => {
    const on = optionCardClasses(true);
    expect(on).toContain("min-h-11");
    expect(on).toContain("bg-primary-tint");
    expect(on).toContain("border-primary");
    expect(on).not.toMatch(/bg-primary(?!-)/);
    expect(optionCardClasses(false)).toContain("border-input-border");
    expect(on).toContain("has-[:focus-visible]:ring-2");
  });

  it("a textarea has the input border and radius and no fixed height", () => {
    const c = inputClasses(false, undefined, "area");
    expect(c).toContain("border-input-border");
    expect(c).toContain("min-h-24");
    expect(c).not.toContain("h-11.5");
  });

  it("a danger text button uses the error text token", () => {
    expect(textButtonClasses({ tone: "danger" })).toContain("text-error-text");
  });
});
