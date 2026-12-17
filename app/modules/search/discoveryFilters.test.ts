import { describe, expect, it } from "vitest";
import { bedsAtLeast, bedsChoice, budgetChoice, budgetSteps, withBudget, withTransaction } from "./discoveryFilters";

describe("budget quick choices", () => {
  it("reads the URL price range back as the choice that wrote it", () => {
    for (const choice of ["any", "under", "between", "over"] as const) {
      expect(budgetChoice(withBudget({}, choice, "JOD"), "JOD")).toBe(choice);
      expect(budgetChoice(withBudget({ type: "rent" }, choice, "JOD"), "JOD")).toBe(choice);
    }
  });

  it("uses rent ranges for rent and sale ranges otherwise, per currency", () => {
    expect(withBudget({ type: "rent" }, "under", "JOD")).toMatchObject({ maxPrice: 500, minPrice: undefined });
    expect(withBudget({ type: "sale" }, "over", "SAR")).toMatchObject({ minPrice: 1_000_000, maxPrice: undefined });
    expect(budgetSteps("XXX", "sale")).toEqual(budgetSteps("JOD", "sale"));
  });

  it("a range from the full filters is custom", () => {
    expect(budgetChoice({ minPrice: 12_345 }, "JOD")).toBe("custom");
    expect(budgetChoice({ type: "rent", maxPrice: 100_000 }, "JOD")).toBe("custom");
  });

  it("switching between rent and sale drops a quick range of the other kind, keeps a custom one", () => {
    const sale = withBudget({}, "between", "JOD");
    expect(withTransaction(sale, "rent", "JOD")).toEqual({ type: "rent", minPrice: undefined, maxPrice: undefined });
    expect(withTransaction(sale, "exchange", "JOD")).toMatchObject({ type: "exchange", minPrice: 100_000, maxPrice: 200_000 });
    expect(withTransaction({ minPrice: 7 }, "rent", "JOD")).toEqual({ type: "rent", minPrice: 7 });
  });
});

describe("bedrooms quick choices", () => {
  it("N or more is the list N…5", () => {
    expect(bedsAtLeast(3)).toEqual([3, 4, 5]);
    expect(bedsChoice({ beds: [3, 4, 5] })).toBe(3);
    expect(bedsChoice({})).toBeNull();
    expect(bedsChoice({ beds: [2] })).toBe("custom");
    expect(bedsChoice({ beds: [5] })).toBe("custom");
  });
});
