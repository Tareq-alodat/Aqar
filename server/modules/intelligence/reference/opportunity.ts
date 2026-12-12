// Opportunity and risk (SPEC §40.6). "Opportunity" is internal / subscribed-investor wording only (§40.14); nothing here is public.
import { clamp, normalCdf, sigmoid, Z_80 } from "./math";
import { MISSING_VALUE } from "./matchScore";
import type { Reliability } from "./valuation";

/**
 * v_value = Φ((ln V − ĝ − ln P) / σ_eff), σ_eff = q_eff / 1.2816. P is the ASKING price and V the closed-price value, so P is
 * compared with the asking equivalent V·e^−ĝ (ln V − ĝ).
 */
export const valueScore = (V: number, P: number, qEff: number, gap: number): number => normalCdf((Math.log(V) - gap - Math.log(P)) / (qEff / Z_80));
/** v_yield = σ((Y_net − Y_ref,area) / 0.01) */
export const yieldScore = (yNet: number, yRef: number): number => sigmoid((yNet - yRef) / 0.01);
/** v_mom = clamp((ĝ12 + 0.05) / 0.15, 0, 1), ĝ12 from the hedonic area index. */
export const momentumScore = (g12: number): number => clamp((g12 + 0.05) / 0.15, 0, 1);

/**
 * OpportunityScore = 100·(0.40 v_value + 0.40 v_yield + 0.20 v_mom). A part that cannot be computed scores 0.5 with the
 * reason `missing` (SPEC §40.2: never dropped and renormalised). NULL when reliability < medium, a risk flag is open, or
 * no part at all can be computed (a score made only of 0.5s says nothing).
 */
export function opportunityScore(args: { value: number | null; yield: number | null; momentum: number | null; reliability: Reliability; openRiskFlags: number }): number | null {
  if ((args.reliability !== "high" && args.reliability !== "medium") || args.openRiskFlags > 0) return null;
  const parts: [number, number | null][] = [[0.4, args.value], [0.4, args.yield], [0.2, args.momentum]];
  if (parts.every(([, v]) => v === null)) return null;
  return 100 * parts.reduce((a, [w, v]) => a + w * (v ?? MISSING_VALUE), 0);
}

/** The parts that scored the `missing` 0.5 (for the explanation line). */
export const opportunityMissing = (args: { value: number | null; yield: number | null; momentum: number | null }): Array<"value" | "yield" | "momentum"> =>
  (["value", "yield", "momentum"] as const).filter((k) => args[k] === null);

export type Band = "low" | "medium" | "high" | "unknown";
export const RISK_INDICATORS = ["market", "liquidity", "vacancy", "valuation_uncertainty", "financing", "data_reliability"] as const;
export type RiskIndicator = (typeof RISK_INDICATORS)[number];
const RANK: Record<Exclude<Band, "unknown">, number> = { low: 0, medium: 1, high: 2 };

/** Overall = the worst known band, never an average. `incomplete` is true when any indicator is unknown; all unknown → "unknown". */
export function overallRisk(bands: Record<RiskIndicator, Band>): { overall: Band; incomplete: boolean } {
  const known = RISK_INDICATORS.map((k) => bands[k]).filter((b): b is Exclude<Band, "unknown"> => b !== "unknown");
  const incomplete = known.length < RISK_INDICATORS.length;
  if (known.length === 0) return { overall: "unknown", incomplete };
  return { overall: known.reduce((w, b) => (RANK[b] > RANK[w] ? b : w)), incomplete };
}

/** Vacancy risk driver: DTL / (DTL + 365), DTL = median days to let. */
export const vacancyRate = (daysToLet: number): number => daysToLet / (daysToLet + 365);

/** Liquidity driver: closed / (closed + expired + withdrawn) over 12 months. */
export const sellThrough = (closed: number, expired: number, withdrawn: number): number => (closed + expired + withdrawn === 0 ? 0 : closed / (closed + expired + withdrawn));
