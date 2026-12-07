import { describe, expect, it } from "vitest";
import { collapseCrumbs } from "./MapChrome";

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
