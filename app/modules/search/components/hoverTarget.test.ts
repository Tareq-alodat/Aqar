import { describe, expect, it } from "vitest";
import { drawnActiveKeys, nextHoverKey, usableHits } from "./hoverTarget";

const plain = (key: string | null) => ({ key, active: false });
const active = (key: string) => ({ key, active: true });

describe("nextHoverKey", () => {
  it("picks the topmost plain hit when nothing is hovered", () => {
    expect(nextHoverKey(null, [], [plain("l:1"), plain("l:2")])).toBe("l:1");
  });

  it("keeps the current target while it is anywhere under the cursor, even below another hit", () => {
    expect(nextHoverKey("l:2", ["l:2"], [plain("l:1"), plain("l:2")])).toBe("l:2");
  });

  it("keeps the current target on its enlarged pin alone (the hovered area only grows)", () => {
    expect(nextHoverKey("b:g1", ["b:g1"], [active("b:g1")])).toBe("b:g1");
  });

  it("keeps the current target on its enlarged pin before the map has redrawn it (drawn keys still old)", () => {
    expect(nextHoverKey("b:g1", [], [active("b:g1")])).toBe("b:g1");
  });

  it("ignores a fading, just un-hovered enlarged pin: it is neither the target nor drawn enlarged", () => {
    expect(nextHoverKey(null, [], [active("b:g1")])).toBeNull();
    expect(nextHoverKey(null, ["l:5"], [active("b:g1")])).toBeNull();
  });

  it("lets a selected pin, drawn enlarged, start a hover where it reaches past its hit disc", () => {
    expect(nextHoverKey(null, ["l:5"], [active("l:5")])).toBe("l:5");
  });

  it("does not let a fading pin take over from the current target", () => {
    expect(nextHoverKey("l:1", ["l:1"], [active("l:9"), plain("l:1")])).toBe("l:1");
    expect(nextHoverKey("l:1", ["l:1"], [active("l:9")])).toBeNull();
  });

  it("moves to a plain hit once the current target is no longer under the cursor", () => {
    expect(nextHoverKey("l:1", ["l:1"], [plain("l:3")])).toBe("l:3");
  });

  it("clears on nothing, and clusters (no key) never become the target", () => {
    expect(nextHoverKey("l:1", ["l:1"], [])).toBeNull();
    expect(nextHoverKey(null, [], [plain(null)])).toBeNull();
  });
});

describe("usableHits", () => {
  it("keeps every plain hit and the active-layer hits of the target or a drawn pin", () => {
    const hits = [active("l:9"), plain("l:1"), plain(null), active("l:1"), active("b:g")];
    expect(usableHits("l:1", [], hits)).toEqual([plain("l:1"), plain(null), active("l:1")]);
    expect(usableHits(null, ["b:g"], hits)).toEqual([plain("l:1"), plain(null), active("b:g")]);
    expect(usableHits(null, [], hits)).toEqual([plain("l:1"), plain(null)]);
  });
});

describe("drawnActiveKeys", () => {
  it("names the active listing and building as the active layers' filters do", () => {
    expect(drawnActiveKeys(null, null)).toEqual([]);
    expect(drawnActiveKeys(7, null)).toEqual(["l:7"]);
    expect(drawnActiveKeys(7, "g1")).toEqual(["l:7", "b:g1"]);
    expect(drawnActiveKeys(null, "")).toEqual([]);
  });
});
