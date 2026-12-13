import { describe, expect, it } from "vitest";
import { ringBBox } from "./polygonBounds";

describe("ringBBox (Re-center, SPEC §5.2)", () => {
  it("is the polygon's west, south, east, north", () => {
    const ring: Array<[number, number]> = [
      [35.9, 31.95],
      [35.95, 31.9],
      [35.88, 32.01],
      [35.9, 31.95],
    ];
    expect(ringBBox(ring)).toEqual([35.88, 31.9, 35.95, 32.01]);
  });

  it("is null for an empty ring", () => {
    expect(ringBBox([])).toBeNull();
  });
});
