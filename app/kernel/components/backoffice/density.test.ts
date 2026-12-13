import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { describe, expect, it } from "vitest";
import { getT } from "~/kernel/i18n";
import { DEFAULT_LOCALE } from "~/kernel/shared/locales";
import { StatusDot } from "~/kernel/components/ui/Badge";
import { LISTING_STATUS_TONE, STATUS_DOT, STATUS_PILL } from "~/kernel/components/ui/classes";
import { LISTING_STATUSES } from "~/kernel/shared/constants";
import { BACKOFFICE_DENSITY_COOKIE, densityFromCookieHeader } from "~/kernel/shared/schemas/density";
import { BackofficeDensityProvider, BO_ROW, BO_ROW_HEIGHT, BO_TH, boCellClasses, DensityToggle } from "./density";
import { Flag } from "./parts";

/**
 * UI-4 (SPEC §14.10): the back-office queues are tables with 52 px rows by default and 40 px as an option, and
 * status is a calm outline pill (dot + ink text), never a solid or bright fill.
 */
const ROOT = path.resolve(import.meta.dirname, "../../../..");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe("row density", () => {
  it("is 52 px by default and 40 px compact", () => {
    expect(BO_ROW_HEIGHT).toEqual({ default: "h-13", compact: "h-10" });
    expect(boCellClasses("default")).toMatch(/\bh-13\b/);
    expect(boCellClasses("compact")).toMatch(/\bh-10\b/);
  });

  it("reads only a known value from the cookie, else the default", () => {
    expect(densityFromCookieHeader(null)).toBe("default");
    expect(densityFromCookieHeader("theme=x")).toBe("default");
    expect(densityFromCookieHeader(`a=1; ${BACKOFFICE_DENSITY_COOKIE}=compact; b=2`)).toBe("compact");
    expect(densityFromCookieHeader(`${BACKOFFICE_DENSITY_COOKIE}=default`)).toBe("default");
    expect(densityFromCookieHeader(`${BACKOFFICE_DENSITY_COOKIE}=huge`)).toBe("default");
    expect(densityFromCookieHeader(`x${BACKOFFICE_DENSITY_COOKIE}=compact`)).toBe("default");
  });

  it("shows the switch with the chosen density pressed", () => {
    const t = getT(DEFAULT_LOCALE);
    const Stub = createRoutesStub([{ path: "/", Component: () => createElement(BackofficeDensityProvider, { initial: "compact", children: createElement(DensityToggle) }) }]);
    const out = html(createElement(Stub));
    expect(out).toContain(`aria-label="${t("backoffice.density.label")}"`);
    expect(out).toMatch(new RegExp(`aria-pressed="true"[^>]*>(<svg.*?</svg>)?${t("backoffice.density.compact")}<`));
    expect(out).toMatch(new RegExp(`aria-pressed="false"[^>]*>${t("backoffice.density.default")}<`));
  });

  it("uses logical alignment, a muted header and a calm hover", () => {
    expect(BO_TH).toContain("text-start");
    expect(BO_TH).toContain("text-muted");
    expect(BO_ROW).toContain("hover:bg-surface");
    expect(`${BO_TH} ${BO_ROW} ${boCellClasses("default")}`).not.toMatch(/\b(text-left|text-right|pl-|pr-|ml-|mr-)/);
  });
});

describe("calm status", () => {
  it("gives every listing status a tone", () => {
    expect(Object.keys(LISTING_STATUS_TONE).sort()).toEqual([...LISTING_STATUSES].sort());
  });

  it("is an outline pill with ink text; only the dot is coloured", () => {
    expect(STATUS_PILL).toContain("h-6");
    expect(STATUS_PILL).toContain("border-border bg-surface");
    expect(STATUS_PILL).toContain("text-foreground");
    const out = html(createElement(StatusDot, { pill: true, tone: "warning" }, "Pending review"));
    expect(out).toContain(STATUS_DOT.warning);
    expect(out).toContain("Pending review");
    // No solid status fill and no amber: the pill itself stays neutral, only the dot carries the tone.
    expect(STATUS_PILL).not.toMatch(/\bbg-(accent|primary|success|error|warning)\b/);
    expect(out.match(/bg-warning/g)).toHaveLength(1);
  });

  it("the moderation StatusBadge has no solid or bright fills any more", () => {
    const src = readFileSync(path.join(ROOT, "app/modules/moderation/components/moderation.tsx"), "utf8");
    expect(src).toContain("<StatusDot pill");
    expect(src).not.toMatch(/bg-(accent|success|error|primary) text-on-/);
  });

  it("the queue screens carry no featured, promoted or gold styling", () => {
    for (const f of ["app/modules/moderation/routes/backoffice-listings.tsx", "app/modules/listings/routes/backoffice-reports.tsx", "app/kernel/components/backoffice/density.tsx"]) {
      const src = readFileSync(path.join(ROOT, f), "utf8");
      expect(src, f).not.toMatch(/featured|promoted|boosted|sponsored|gold|ribbon/i);
      expect(src, f).not.toMatch(/\bbg-accent\b|\btext-accent\b/);
    }
  });
});

describe("pending queue dates", () => {
  it("shows the submitted date as visible text, not only as a tooltip", () => {
    const src = readFileSync(path.join(ROOT, "app/modules/moderation/routes/backoffice-listings.tsx"), "utf8");
    expect(src).toMatch(/<span className="text-xs tabular-nums text-muted">\{formatDate\(item\.submittedAt\)\}<\/span>/);
  });
});

describe("queue flag", () => {
  it("icon-only keeps its text for tooltips and screen readers", () => {
    const out = html(createElement(Flag, { icon: "overdue", iconOnly: true, children: "Overdue" }));
    expect(out).toContain('title="Overdue"');
    expect(out).toContain('<span class="sr-only">Overdue</span>');
    expect(out).toMatch(/\bsize-6\b/);
  });
});
