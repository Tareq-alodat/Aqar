import { BED_OPTIONS, BEDS_OR_MORE, type SearchFilters } from "~/modules/search/schemas/mapSearch";

/**
 * The discovery bar's quick choices (the warm redesign): budget ranges and "N or more" bedrooms, written to and read
 * from the same URL filters as the full filter panel (`minPrice` / `maxPrice`, `beds`). A value the quick choices
 * cannot show (set in "More filters" or by a link) reads as "custom".
 */

/**
 * Two steps per currency: under the first, between them, over the second. Sale prices, and rents per month (the rent
 * budget compares every rent's monthly equivalent, SPEC §5.3). A named constant until the country settings carry them.
 */
const BUDGET_STEPS: Record<string, { sale: [number, number]; rent: [number, number] }> = {
  JOD: { sale: [100_000, 200_000], rent: [500, 1_000] },
  KWD: { sale: [100_000, 250_000], rent: [300, 600] },
  SAR: { sale: [500_000, 1_000_000], rent: [2_000, 5_000] },
  AED: { sale: [1_000_000, 2_000_000], rent: [5_000, 10_000] },
  EGP: { sale: [2_000_000, 5_000_000], rent: [10_000, 25_000] },
  EUR: { sale: [250_000, 500_000], rent: [800, 1_500] },
};
const FALLBACK_STEPS = BUDGET_STEPS.JOD!;

export type BudgetKind = "sale" | "rent";
export type BudgetChoice = "any" | "under" | "between" | "over" | "custom";

/** Rents use rent ranges; "All", "Buy" and "Exchange" use sale prices. */
export const budgetKind = (f: SearchFilters): BudgetKind => (f.type === "rent" ? "rent" : "sale");

export function budgetSteps(currency: string, kind: BudgetKind): [number, number] {
  return (BUDGET_STEPS[currency] ?? FALLBACK_STEPS)[kind];
}

export function budgetChoice(f: SearchFilters, currency: string): BudgetChoice {
  const [a, b] = budgetSteps(currency, budgetKind(f));
  const { minPrice: min, maxPrice: max } = f;
  if (min === undefined && max === undefined) return "any";
  if (min === undefined && max === a) return "under";
  if (min === a && max === b) return "between";
  if (min === b && max === undefined) return "over";
  return "custom";
}

export function withBudget(f: SearchFilters, choice: Exclude<BudgetChoice, "custom">, currency: string): SearchFilters {
  const [a, b] = budgetSteps(currency, budgetKind(f));
  const range = { any: [undefined, undefined], under: [undefined, a], between: [a, b], over: [b, undefined] }[choice];
  return { ...f, minPrice: range[0], maxPrice: range[1] };
}

/**
 * A new transaction type. A quick budget range of the other kind (a sale range on switching to rent, and back) would
 * be meaningless, so it is dropped; a custom range is the user's own and stays.
 */
export function withTransaction(f: SearchFilters, type: SearchFilters["type"], currency: string): SearchFilters {
  const next: SearchFilters = { ...f, type };
  const before = budgetChoice(f, currency);
  if (budgetKind(next) !== budgetKind(f) && before !== "any" && before !== "custom") return { ...next, minPrice: undefined, maxPrice: undefined };
  return next;
}

/** "N or more" as the beds list N…5 (5 stands for 5+). */
export const BEDS_MIN_OPTIONS = BED_OPTIONS.filter((b) => b < BEDS_OR_MORE);

export function bedsAtLeast(n: number): number[] {
  return BED_OPTIONS.filter((b) => b >= n);
}

/** The "N or more" the beds list stands for; `null` for none; "custom" for another set. */
export function bedsChoice(f: SearchFilters): number | null | "custom" {
  const beds = f.beds;
  if (!beds?.length) return null;
  const min = Math.min(...beds);
  const want = bedsAtLeast(min);
  const same = want.length === beds.length && want.every((b) => beds.includes(b));
  return same && min < BEDS_OR_MORE ? min : "custom";
}
