import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAP_ROUTE_ID } from "~/kernel/hooks/useOnMap";
import { HEADER_GLOBE_CONTROL, HEADER_ICON_CONTROL, HEADER_MENU_ACTION, HEADER_TEXT_CONTROL } from "./headerStyles";

/**
 * The shell (SPEC §14.7, UI-1b; the warm direction): header, mobile menu, user menu, footer and the staging banner. Touch targets,
 * the route id the shell keys on, logical direction, tokens and neutrality.
 */
const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, "../../../..");
const FILES = readdirSync(DIR).filter((f) => f.endsWith(".tsx") || f === "headerStyles.ts");
const code = (f: string) =>
  readFileSync(path.join(DIR, f), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("the map page id", () => {
  it("is the route id of `:country/map` in app/routes.ts (the file path without the extension)", () => {
    const routes = readFileSync(path.join(ROOT, "app/routes.ts"), "utf8");
    const file = /route\(":country\/map",\s*"([^"]+)"\)/.exec(routes)?.[1];
    expect(file, "the map route in app/routes.ts").toBeTruthy();
    expect(MAP_ROUTE_ID).toBe(file!.replace(/\.tsx?$/, ""));
  });

  it("the shell keys on it only through useOnMap, never on a literal id", () => {
    for (const f of FILES) expect(code(f), f).not.toMatch(/routes\/map["']/);
    expect(readFileSync(path.join(ROOT, "app/routes/lang.tsx"), "utf8")).not.toMatch(/routes\/map["']/);
  });
});

describe("touch targets: 44 px on mobile, 36 px from md (SPEC §14.3)", () => {
  it("header text controls and icon buttons", () => {
    expect(HEADER_TEXT_CONTROL).toMatch(/\bh-11\b.*\bmd:h-9\b/);
    expect(HEADER_ICON_CONTROL).toMatch(/\bsize-11\b.*\bmd:size-9\b/);
    expect(HEADER_GLOBE_CONTROL).toMatch(/\bsize-11\b.*\bmd:size-9\b/);
  });

  it("the header is 60 px on mobile and 74 px from md", () => {
    expect(code("Header.tsx")).toContain("h-15");
    expect(code("Header.tsx")).toContain("md:h-18.5");
  });

  it("the mobile menu's rows are at least 44 px", () => {
    expect(HEADER_MENU_ACTION).toContain("min-h-11");
    expect(code("MobileMenu.tsx")).toContain("min-h-14");
  });
});

describe("gutters and spacing (SPEC §14.11)", () => {
  it("the header and footer use gutters 16 on mobile and 24 from md", () => {
    expect(code("Header.tsx")).toMatch(/px-4[^"]*md:px-6/);
    expect(code("Footer.tsx")).toMatch(/px-4[^"]*md:px-6/);
  });
});

describe.each(FILES)("%s", (f) => {
  it("uses logical direction only, theme tokens only and no arbitrary pixel spacing", () => {
    const c = code(f);
    expect(c, "physical direction").not.toMatch(/["'\s](?:p[lr]|m[lr]|left|right|text-left|text-right|border-[lr]|rounded-[lr]|rounded-t[lr]|rounded-b[lr])-/);
    expect(c, "hex colours").not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(c, "palette colours").not.toMatch(/\b(?:bg|text|border|ring)-(?:red|blue|green|yellow|orange|purple|pink|gray|slate|zinc|amber|emerald|sky|indigo)-\d/);
    expect(c, "arbitrary px spacing").not.toMatch(/\b(?:p|px|py|ps|pe|pt|pb|m|mx|my|ms|me|mt|mb|gap|space-[xy])-\[[\d.]+px\]/);
  });

  it("has no featured, promoted or boosted look", () => {
    expect(code(f)).not.toMatch(/featured|promoted|boosted|sponsored|ribbon|gold|glow/i);
  });

  it("uses amber only for the unread count and the staging banner", () => {
    const amber = code(f).match(/bg-accent|variant:\s*"accent"/g) ?? [];
    const allowed: Record<string, number> = { "UserMenu.tsx": 1, "StagingBanner.tsx": 1 };
    expect(amber.length).toBeLessThanOrEqual(allowed[f] ?? 0);
  });
});
