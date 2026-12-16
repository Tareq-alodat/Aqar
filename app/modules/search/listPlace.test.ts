import { describe, expect, it } from "vitest";
import type { BBox } from "~/kernel/shared";
import { listPlace } from "./listPlace";

const amman = { name: "Amman", bbox: [35.5, 31.4, 36.6, 32.2] as BBox };
const abdoun = { name: "Abdoun", bbox: [35.86, 31.93, 35.9, 31.96] as BBox };

describe("listPlace (the list heading's place)", () => {
  it("names the deepest area that holds the whole view", () => {
    expect(listPlace([amman, abdoun], [35.865, 31.935, 35.895, 31.955])?.name).toBe("Abdoun");
    expect(listPlace([amman, abdoun], [35.7, 31.8, 36.1, 32.0])?.name).toBe("Amman");
  });
  it("allows a little of the view past the area's edge", () => {
    expect(listPlace([amman], [35.45, 31.5, 36.5, 32.1])?.name).toBe("Amman");
  });
  it("at a wide zoom (the whole country) names no area: the heading uses the country", () => {
    expect(listPlace([amman], [34.5, 29.0, 39.5, 33.5])).toBeNull();
    expect(listPlace([], [35.8, 31.9, 35.9, 32.0])).toBeNull();
  });
  it("before the map reports its view, uses the deepest area of the path", () => {
    expect(listPlace([amman, abdoun], null)?.name).toBe("Abdoun");
  });
});
