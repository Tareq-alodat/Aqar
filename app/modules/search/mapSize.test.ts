import { describe, expect, it } from "vitest";
import { mapSizeCookieValue, mapSizeFromCookie, parseMapSize } from "./mapSize";

describe("map size cookie", () => {
  it("reads a usable size", () => {
    expect(parseMapSize("1280x640")).toEqual({ width: 1280, height: 640 });
    expect(mapSizeFromCookie("theme=light; map_size=900x700; country=jo")).toEqual({ width: 900, height: 700 });
  });

  it("ignores anything that is not a map size", () => {
    for (const v of ["", "x", "0x0", "100x700", "900x99999", "900x700x1", "-900x700", "900.5x700", "abc"]) expect(parseMapSize(v)).toBeNull();
    expect(mapSizeFromCookie(undefined)).toBeNull();
    expect(mapSizeFromCookie("theme=light")).toBeNull();
  });

  it("writes rounded sizes and refuses a folded map", () => {
    expect(mapSizeCookieValue({ width: 900.4, height: 699.6 }, true)).toBe("map_size=900x700; Path=/; Max-Age=31536000; SameSite=Lax; Secure");
    expect(mapSizeCookieValue({ width: 0, height: 700 }, false)).toBeNull();
  });
});
