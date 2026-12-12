import { describe, expect, it } from "vitest";
import { RANK_INPUT_KEYS, bestFitOrder, toRankInput, utcDate, type RankInput } from "./bestFit";
import { CRITERIA, PURPOSE_PRIORS, matchScore } from "./matchScore";
import { mulberry32, sha256Hex } from "./math";

const ctx = { weights: PURPOSE_PRIORS.family_home, requested: CRITERIA };
const day = new Date("2026-12-12T10:00:00Z");

function synthetic(n: number) {
  const r = mulberry32(42);
  return Array.from({ length: n }, (_, i) => ({
    propertyId: `p${String(i).padStart(3, "0")}`,
    values: { price: r(), location: r(), area: r(), amenities: r(), specs: r() },
    // Fields that must never matter:
    listerId: `u${i % 7}`, plan: "free", qualityScore: r(), photosCount: Math.floor(r() * 20), commissionRate: r() * 0.05, isPaid: false, publishedAt: `2026-0${1 + (i % 9)}-01`,
  }));
}

describe("best-fit order (SPEC §40.3)", () => {
  it("is MatchScore descending", () => {
    const items: RankInput[] = [
      { propertyId: "a", values: { price: 0.2, location: 0.2, area: 0.2, amenities: 0.2, specs: 0.2 } },
      { propertyId: "b", values: { price: 1, location: 1, area: 1, amenities: 1, specs: 1 } },
      { propertyId: "c", values: { price: 0.6, location: 0.6, area: 0.6, amenities: 0.6, specs: 0.6 } },
    ];
    expect(bestFitOrder(items, { ...ctx, date: day }).map((x) => x.propertyId)).toEqual(["b", "c", "a"]);
  });
  it("breaks ties by sha256(property_id || UTC date), the same all day and re-shuffled the next", () => {
    const flat = { price: 0.5, location: 0.5, area: 0.5, amenities: 0.5, specs: 0.5 };
    const items: RankInput[] = Array.from({ length: 12 }, (_, i) => ({ propertyId: `t${i}`, values: flat }));
    const order = (d: Date) => bestFitOrder(items, { ...ctx, date: d }).map((x) => x.propertyId);
    const expected = (d: string) => items.map((i) => i.propertyId).sort((a, b) => (sha256Hex(a, d) < sha256Hex(b, d) ? -1 : 1));
    expect(order(day)).toEqual(expected("2026-12-12"));
    expect(order(new Date("2026-12-12T23:59:59Z"))).toEqual(order(new Date("2026-12-12T00:00:01Z"))); // same UTC date
    expect(order(new Date("2026-12-13T00:00:01Z"))).toEqual(expected("2026-12-13"));
    expect(order(new Date("2026-12-13T00:00:01Z"))).not.toEqual(order(day)); // 12 items: 1/12! chance of a coincidence
    expect(utcDate(new Date("2026-12-12T23:59:59Z"))).toBe("2026-12-12");
  });
  it("never hides a result", () => {
    const items = synthetic(60).map(toRankInput);
    expect(bestFitOrder(items, { ...ctx, date: day })).toHaveLength(60);
  });
});

describe("neutrality invariance (CLAUDE.md: no featured state; SPEC §40.3)", () => {
  // Scope of this guard: it proves that the ranking reads only the allow-listed RankInput (the projection drops every other
  // field). It cannot prove that the criterion VALUES were built without a forbidden field, because they arrive here already
  // computed. That second guard belongs where OR-1 builds the values from the database row (SPEC §40.2): mutate the
  // forbidden columns of the row and assert the values, the scores and the order are identical.
  it("the projection drops lister, plan, quality, photo, commission and payment fields, so they cannot change a score or the order", () => {
    const base = synthetic(60);
    const mutated = base.map((l, i) => ({
      ...l,
      listerId: `other-${i}`, plan: "enterprise", qualityScore: 1 - l.qualityScore, photosCount: 99, commissionRate: 0.5, isPaid: true, publishedAt: "2030-01-01",
    }));
    const a = bestFitOrder(base.map(toRankInput), { ...ctx, date: day });
    const b = bestFitOrder(mutated.map(toRankInput), { ...ctx, date: day });
    expect(b.map((x) => x.propertyId)).toEqual(a.map((x) => x.propertyId));
    expect(b.map((x) => x.result.score)).toEqual(a.map((x) => x.result.score));
    // and directly: the score of one listing is the same function of its criterion values only.
    expect(matchScore({ ...ctx, values: base[0]!.values }).score).toBe(a.find((x) => x.propertyId === base[0]!.propertyId)!.result.score);
  });
  it("the ranking input has no forbidden field", () => {
    for (const key of RANK_INPUT_KEYS) expect(key).not.toMatch(/lister|owner|plan|subscription|quality|commission|paid|fresh|yield|feature|boost|promot|sponsor|ribbon/i);
    expect(Object.keys(toRankInput(synthetic(1)[0]!)).sort()).toEqual([...RANK_INPUT_KEYS].sort());
  });
});
