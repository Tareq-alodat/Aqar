import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAP_ROUTE_ID } from "~/kernel/hooks/useOnMap";
import { HEADER_ICON_CONTROL, HEADER_TEXT_CONTROL } from "./headerStyles";
import { navItemClasses } from "./MobileNav";
import { STAGING_BANNER_HEIGHT, STAGING_BANNER_VAR } from "./StagingBanner";

/**
 * The shell (SPEC §14.7, UI-1b): header, user menu, bottom nav, footer and the staging banner. Touch targets,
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
  });

  it("the header and bottom nav heights, and the bottom nav items fill a 56 px bar", () => {
    expect(code("Header.tsx")).toContain("h-14");
    expect(code("Header.tsx")).toContain("md:h-16");
    expect(code("MobileNav.tsx")).toContain("h-14 shrink-0");
    expect(navItemClasses(false)).toContain("flex-1");
    expect(navItemClasses(false)).toContain("text-xs");
  });

  it("the current bottom-nav item is bold as well as coloured", () => {
    expect(navItemClasses(true)).toContain("font-semibold text-primary-text");
    expect(navItemClasses(false)).not.toContain("font-semibold");
  });
});

describe("the phone header (SPEC §14.7, UI-1d)", () => {
  it("below md holds only the lockup, the bell and one menu; the rest is in the menu or from md", () => {
    const header = code("Header.tsx");
    // The phone cluster is `md:hidden`: the bell (signed in) and the menu, nothing else.
    const phone = /<div className="[^"]*md:hidden">([\s\S]*?)<\/div>/.exec(header)?.[1] ?? "";
    expect(phone).toContain("NotificationsLink");
    expect(phone).toContain("<HeaderMenu");
    expect(phone).not.toMatch(/data-header-add|ThemeToggle|data-header-language|UserMenu|LayoutDashboard/);
    // Everything else is in the desktop nav, hidden below md.
    expect(header).toMatch(/<nav className="hidden[^"]*md:flex">/);
    expect(header).toMatch(/<nav[\s\S]*data-header-add[\s\S]*data-header-language[\s\S]*<ThemeToggle \/>[\s\S]*<UserMenu/);
  });

  it("the menu holds the language and theme switches, the back office, the account links and log in / out", () => {
    const menu = code("HeaderMenu.tsx");
    for (const part of ["data-menu-language", 'ThemeToggle variant="menu"', "data-menu-backoffice", "data-menu-login", "data-menu-logout", "account/agent-application", "auth.signedInAs"]) {
      expect(menu, part).toContain(part);
    }
    // Add listing is a plain menu row, never the amber button, and not on the map page (its bottom nav has Add).
    expect(menu).toMatch(/canAdd && !onMap[\s\S]*data-menu-add/);
  });

  it("the lockup shows the full wordmark at every width (no mark-only breakpoint)", () => {
    expect(code("Brand.tsx")).not.toMatch(/max-\[\d+px\]:hidden/);
  });

  it("the header stacks above the page (its menu panel must not go under the map's overlays and bottom nav)", () => {
    expect(code("Header.tsx")).toMatch(/sticky top-0 z-40/);
  });
});

describe("the staging banner (docs/deploy/staging.md)", () => {
  it("is a strip in the normal flow, not an overlay: it cannot cover the header", () => {
    const banner = code("StagingBanner.tsx");
    expect(banner).not.toMatch(/\b(?:fixed|absolute|sticky|inset-|z-\[?\d)/);
    expect(banner).toContain("h-6");
    expect(STAGING_BANNER_HEIGHT).toBe("1.5rem");
  });

  it("the layouts that fill the viewport subtract its height (the variable the body sets on staging)", () => {
    expect(readFileSync(path.join(ROOT, "app/root.tsx"), "utf8")).toContain(`[${STAGING_BANNER_VAR}:${STAGING_BANNER_HEIGHT}]`);
    for (const f of ["app/routes/lang.tsx", "app/modules/search/routes/map.tsx", "app/root.tsx"]) {
      expect(readFileSync(path.join(ROOT, f), "utf8"), f).toContain(`var(${STAGING_BANNER_VAR},0rem)`);
    }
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

  it("uses amber only for Add listing (the button), the unread count and the staging banner", () => {
    const amber = code(f).match(/bg-accent|variant:\s*"accent"/g) ?? [];
    const allowed: Record<string, number> = { "Header.tsx": 1, "UserMenu.tsx": 1, "StagingBanner.tsx": 1 };
    expect(amber.length).toBeLessThanOrEqual(allowed[f] ?? 0);
  });
});
