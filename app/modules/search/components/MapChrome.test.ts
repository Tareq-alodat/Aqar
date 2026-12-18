import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type * as Kernel from "~/kernel";
import { NOT_YET_FLAGS } from "~/modules/search/notYet";
import { collapseCrumbs, jumpSelection } from "./MapChrome";
import type { AreaSummary } from "./types";
import { dayKey, dayLabel, groupByDay } from "./dayHeaders";

vi.mock("~/kernel", async (orig) => {
  const kernel = await orig<typeof Kernel>();
  return { ...kernel, useLocale: () => "en" as const, useT: () => kernel.getT("en") };
});
const { ClosedPricesPanel, LayersControl, ListTabs, SaveSearchButton } = await import("./MarketItems");
const render = (el: ReactElement) => renderToStaticMarkup(createElement(MemoryRouter, null, el));

describe("map breadcrumb", () => {
  const c = (key: string, label: string) => ({ key, label, bbox: null });

  it("collapses consecutive duplicate names, keeping the deeper part", () => {
    expect(collapseCrumbs([c("jo", "الأردن"), c("gov", "عمان"), c("city", "عمان"), c("area", "خلدا")]).map((x) => x.key)).toEqual(["jo", "city", "area"]);
    expect(collapseCrumbs([c("jo", "Jordan"), c("gov", "Aqaba"), c("city", "Aqaba")]).map((x) => x.key)).toEqual(["jo", "city"]);
  });

  it("keeps different and non-consecutive names", () => {
    expect(collapseCrumbs([c("jo", "Jordan"), c("gov", "Irbid"), c("x", "Ramtha"), c("y", "Irbid")]).map((x) => x.key)).toEqual(["jo", "gov", "x", "y"]);
    expect(collapseCrumbs([])).toEqual([]);
  });
});

describe("jump dropdowns follow the filter, else the view (SPEC §5.2)", () => {
  const area = (id: number, level: string, parentId: number | null, nameEn: string): AreaSummary => ({ id, parentId, level, nameAr: nameEn, nameEn, bbox: [35, 31, 36, 32] });
  const amman = area(1, "governorate", null, "Amman");
  const irbid = area(2, "governorate", null, "Irbid");
  const abdoun = area(11, "area", 1, "Abdoun");
  const khalda = area(12, "area", 1, "Khalda");
  const areas = [amman, irbid, abdoun, khalda];
  const ids = (s: ReturnType<typeof jumpSelection>) => [s.governorate?.id, s.city?.id];

  it("an area filter wins over the view", () => {
    const s = jumpSelection(areas, [irbid], [amman, abdoun]);
    expect(ids(s)).toEqual([2, undefined]);
    expect(s.fromFilter).toBe(true);
    expect(ids(jumpSelection(areas, [amman, khalda], [amman, abdoun]))).toEqual([1, 12]);
  });

  it("no filter, the view inside Amman › Abdoun: Amman and Abdoun (the breadcrumb's place)", () => {
    const s = jumpSelection(areas, null, [amman, abdoun]);
    expect(ids(s)).toEqual([1, 11]);
    expect(s.cities.map((c) => c.id)).toEqual([11, 12]);
    expect(s.fromFilter).toBe(false);
    expect(ids(jumpSelection(areas, null, [amman]))).toEqual([1, undefined]);
  });

  it("a country-wide view: All governorates, no city dropdown", () => {
    const s = jumpSelection(areas, null, []);
    expect(ids(s)).toEqual([undefined, undefined]);
    expect(s.cities).toEqual([]);
  });
});

describe("day headers under the newest sort (SPEC §5.7)", () => {
  const AMMAN = "Asia/Amman";
  it("days are calendar days in the country's zone", () => {
    // 22:30 UTC on 1 Dec is already 2 Dec in Amman (UTC+3).
    expect(dayKey(new Date("2026-12-01T22:30:00Z"), AMMAN)).toBe("2026-12-02");
    expect(dayKey(new Date("2026-12-01T20:30:00Z"), AMMAN)).toBe("2026-12-01");
  });

  it("Today, Yesterday, then the date with Western digits (the year only when it differs)", () => {
    const now = new Date("2026-12-12T09:00:00Z");
    expect(dayLabel("2026-12-12", now, AMMAN, "en")).toEqual({ kind: "today" });
    expect(dayLabel("2026-12-11", now, AMMAN, "ar")).toEqual({ kind: "yesterday" });
    expect(dayLabel("2026-12-03", now, AMMAN, "en")).toEqual({ kind: "date", text: "December 3" });
    const ar = dayLabel("2025-11-30", now, AMMAN, "ar");
    expect(ar.kind === "date" && /30/.test(ar.text) && /2025/.test(ar.text) && !/[٠-٩]/.test(ar.text)).toBe(true);
  });

  it("groups runs of the same day without moving any card; a card without a date joins the run before it", () => {
    const items = [
      { id: 1, publishedAt: "2026-12-12T08:00:00Z" },
      { id: 2, publishedAt: "2026-12-12T06:00:00Z" },
      { id: 3, publishedAt: null },
      { id: 4, publishedAt: "2026-12-10T06:00:00Z" },
    ];
    const runs = groupByDay(items, AMMAN);
    expect(runs.map((r) => [r.key, r.items.map((i) => i.id)])).toEqual([
      ["2026-12-12", [1, 2, 3]],
      ["2026-12-10", [4]],
    ]);
    expect(runs.flatMap((r) => r.items)).toEqual(items);
  });
});

describe("market items (SPEC §5.7)", () => {
  it("save search and the closed-prices tab read their flags and stay hidden while they are off (no dead buttons)", () => {
    expect(NOT_YET_FLAGS).toEqual({ saveSearch: "alerts", closedPrices: "closed_prices" });
    expect(render(createElement(SaveSearchButton, { signedIn: false, loginHref: "/en/login", ready: { alerts: false } }))).toBe("");
    expect(render(createElement(SaveSearchButton, { signedIn: false, loginHref: "/en/login" }))).toBe("");
    expect(render(createElement(ListTabs, { tab: "available", onTab: () => {} }))).toBe("");
  });

  it("once ready, save search sends a visitor to login and back to the same state", () => {
    const href = "/en/login?next=%2Fen%2Fjo%2Fmap%3Ftype%3Dsale";
    const out = render(createElement(SaveSearchButton, { signedIn: false, loginHref: href, ready: { alerts: true } }));
    expect(out).toContain(`href="${href.replace(/&/g, "&amp;")}"`);
    expect(out).toContain("Save this search");
    // Signed in without the milestone-8 action: nothing rather than a button that does nothing.
    expect(render(createElement(SaveSearchButton, { signedIn: true, loginHref: href, ready: { alerts: true } }))).toBe("");
  });

  it("once ready, the tabs are a tablist; the closed-prices panel shows no number below the minimum", () => {
    const tabs = render(createElement(ListTabs, { tab: "closed", onTab: () => {}, ready: { closed_prices: true } }));
    expect(tabs).toContain('role="tablist"');
    expect(tabs).toMatch(/aria-selected="true"[^>]*>(?:<[^>]+>)*Closed prices</);
    const empty = render(createElement(ClosedPricesPanel, { summary: null }));
    expect(empty).toContain("data-insufficient");
    expect(empty).not.toMatch(/Based on|per m²/);
    expect(empty).toContain("Reference estimate, not an official valuation.");
    expect(empty).not.toMatch(/market price/i);
    const full = render(createElement(ClosedPricesPanel, { summary: { deals: 7, medianPpm2: "JOD 850", period: "Jan–Dec 2026", updated: "1 Dec 2026" } }));
    expect(full).toContain("Based on 7 completed deals, updated 1 Dec 2026");
  });

  it("the layers control is hidden while it would hold only the outlines", () => {
    expect(render(createElement(LayersControl, { outlines: true, onOutlines: () => {}, layers: ["outlines"] }))).toBe("");
    const two = render(createElement(LayersControl, { outlines: true, onOutlines: () => {}, layers: ["outlines", "heat"] }));
    expect(two).toContain("Map layers");
  });

  it("the layers control holds the outlines and the prices on the pins", () => {
    const out = render(createElement(LayersControl, { outlines: true, onOutlines: () => {}, prices: false, onPrices: () => {} }));
    expect(out).toContain("Map layers");
  });
});
