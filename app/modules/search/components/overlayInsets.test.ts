import { describe, expect, it } from "vitest";
import { fitPadding, NO_INSETS, overlayInsets } from "./overlayInsets";

const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height });
// The desktop map at 1366 × 800 (map area 898 × 665 at 468, 135) and its controls, as measured in the app.
const MAP = box(468, 135, 898, 665);
const controls = (dir: "ltr" | "rtl") => {
  const x = (fromStart: number, width: number) => (dir === "ltr" ? MAP.left + fromStart : MAP.right - fromStart - width);
  return [
    { side: "bottom" as const, rect: box(x(12, 105), MAP.bottom - 40 - 36, 105, 36) }, // legend: bottom-10 start-3
    { side: "end" as const, rect: box(x(898 - 39, 29), MAP.top + 10, 29, 58) }, // zoom buttons: top end
    { side: "top" as const, rect: box(MAP.left + 12, MAP.top + 12, 874, 58) }, // path / jump-to row: top-3
    { side: "bottom" as const, rect: box(x(700, 198), MAP.bottom - 18, 198, 18) }, // attribution: bottom end
  ];
};

describe("overlayInsets", () => {
  it("reserves each control's depth on its side, mirrored in RTL", () => {
    expect(overlayInsets(MAP, controls("ltr"), "ltr")).toEqual({ top: 70, bottom: 76, left: 0, right: 39 });
    expect(overlayInsets(MAP, controls("rtl"), "rtl")).toEqual({ top: 70, bottom: 76, left: 39, right: 0 });
  });

  it("reads start / end in the control's own direction: the rail is on the left in both languages", () => {
    // The control rail: start-3 top-3 inside a left-to-right wrapper, 40 px wide.
    const rail = { side: "start" as const, rect: box(MAP.left + 12, MAP.top + 12, 40, 300), dir: "ltr" as const };
    expect(overlayInsets(MAP, [rail], "rtl")).toEqual({ top: 0, bottom: 0, left: 52, right: 0 });
    expect(overlayInsets(MAP, [rail], "ltr")).toEqual({ top: 0, bottom: 0, left: 52, right: 0 });
  });

  it("ignores hidden controls (the legend below lg)", () => {
    expect(overlayInsets(MAP, [{ side: "bottom", rect: box(0, 0, 0, 0) }], "ltr")).toEqual(NO_INSETS);
  });
});

describe("fitPadding", () => {
  it("keeps 48 px beyond the controls, less what the map's own padding already keeps clear", () => {
    const insets = { top: 70, bottom: 76, left: 0, right: 39 };
    expect(fitPadding(insets, NO_INSETS)).toEqual({ top: 118, bottom: 124, left: 48, right: 87 });
    // Phones: the map is already padded below the top overlay and above the results sheet.
    expect(fitPadding({ top: 68, bottom: 18, left: 0, right: 0 }, { top: 68, bottom: 96, left: 0, right: 0 })).toEqual({ top: 48, bottom: 48, left: 48, right: 48 });
  });
});
