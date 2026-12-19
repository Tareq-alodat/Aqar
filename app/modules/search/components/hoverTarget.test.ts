import { describe, expect, it } from "vitest";
import { nextHoverKey, usableHits } from "./hoverTarget";

const plain = (key: string | null) => ({ key, active: false });
const active = (key: string) => ({ key, active: true });

describe("nextHoverKey", () => {
  it("picks the topmost plain hit when nothing is hovered", () => {
    expect(nextHoverKey(null, [plain("l:1"), plain("l:2")])).toBe("l:1");
  });

  it("keeps the current target while it is anywhere under the cursor, even below another hit", () => {
    expect(nextHoverKey("l:2", [plain("l:1"), plain("l:2")])).toBe("l:2");
  });

  it("keeps the current target on its enlarged pin alone (the hovered area only grows)", () => {
    expect(nextHoverKey("b:g1", [active("b:g1")])).toBe("b:g1");
  });

  it("never lets an enlarged pin start a hover: a fading, just un-hovered pin is ignored", () => {
    expect(nextHoverKey(null, [active("b:g1")])).toBeNull();
  });

  it("does not let another feature's enlarged pin take over from the current target", () => {
    expect(nextHoverKey("l:1", [active("l:9"), plain("l:1")])).toBe("l:1");
    expect(nextHoverKey("l:1", [active("l:9")])).toBeNull();
  });

  it("moves to a plain hit once the current target is no longer under the cursor", () => {
    expect(nextHoverKey("l:1", [plain("l:3")])).toBe("l:3");
  });

  it("clears on nothing, and clusters (no key) never become the target", () => {
    expect(nextHoverKey("l:1", [])).toBeNull();
    expect(nextHoverKey(null, [plain(null)])).toBeNull();
  });
});

describe("usableHits", () => {
  it("drops active-layer hits that are not the current target and keeps everything plain", () => {
    const hits = [active("l:9"), plain("l:1"), plain(null), active("l:1")];
    expect(usableHits("l:1", hits)).toEqual([plain("l:1"), plain(null), active("l:1")]);
    expect(usableHits(null, hits)).toEqual([plain("l:1"), plain(null)]);
  });
});
