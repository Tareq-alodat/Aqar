import { describe, expect, it } from "vitest";
import { LOCATION_PRIVACY } from "../../../services/buildingService";
import { computeDisplayPoint, destination, distanceMeters } from "./locationService";

/** The public offset (SPEC §4.3): 50–100 m. */
const RANGE = LOCATION_PRIVACY.offset;

const abdoun = { lng: 35.8792, lat: 31.9451 };

describe("computeDisplayPoint", () => {
  it("never returns the true point: always moves it 50–100 m", () => {
    for (let i = 0; i < 500; i++) {
      const moved = computeDisplayPoint(abdoun, RANGE);
      const d = distanceMeters(abdoun, moved);
      expect(d).toBeGreaterThanOrEqual(RANGE.minM - 0.5);
      expect(d).toBeLessThanOrEqual(RANGE.maxM + 0.5);
    }
  });

  it("uses the bounds of the random range", () => {
    expect(distanceMeters(abdoun, computeDisplayPoint(abdoun, RANGE, () => 0))).toBeCloseTo(50, 0);
    expect(distanceMeters(abdoun, computeDisplayPoint(abdoun, RANGE, () => 0.999999))).toBeCloseTo(100, 0);
  });

  it("spreads directions (not always the same bearing)", () => {
    const bearings = new Set(
      Array.from({ length: 50 }, () => {
        const p = computeDisplayPoint(abdoun, RANGE);
        return `${Math.sign(p.lng - abdoun.lng)}${Math.sign(p.lat - abdoun.lat)}`;
      }),
    );
    expect(bearings.size).toBeGreaterThan(1);
  });
});

describe("destination", () => {
  it("goes north for bearing 0", () => {
    const p = destination(abdoun, 0, 1000);
    expect(p.lng).toBeCloseTo(abdoun.lng, 6);
    expect(p.lat).toBeGreaterThan(abdoun.lat);
    expect(distanceMeters(abdoun, p)).toBeCloseTo(1000, 0);
  });

  it("goes east for bearing π/2", () => {
    const p = destination(abdoun, Math.PI / 2, 1000);
    expect(p.lng).toBeGreaterThan(abdoun.lng);
    expect(distanceMeters(abdoun, p)).toBeCloseTo(1000, 0);
  });
});
