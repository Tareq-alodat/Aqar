/**
 * The price indicator's display rules (SPEC §28.2, designed in UI-3, data from milestone 12b): pure functions, so
 * the wording rules are tested without rendering.
 */

export const CONFIDENCE_LEVELS = ["high", "medium", "low", "insufficient"] as const;
export type Confidence = (typeof CONFIDENCE_LEVELS)[number];
/** Neutral words only: within / below / above the range — never "opportunity" (§28.2). */
export const PRICE_CLASSES = ["within", "below", "above"] as const;
export type PriceClass = (typeof PRICE_CLASSES)[number];

/** What the listing page shows (built by OR in 12b; every figure carries its confidence and basis). */
export interface PriceIndicatorData {
  confidence: Confidence;
  /** The estimated value range; null at `insufficient` (no number is shown). */
  range: { low: number; high: number } | null;
  /** The public classification (flag `public_price_classification`); shown only at high or medium confidence. */
  classification: PriceClass | null;
  /** "Based on asking prices of N similar listings" or, where §28.2 allows, "based on N completed deals". */
  basis: { kind: "asking" | "deals"; count: number; updatedAt: string };
}

/** The 3-bar confidence glyph: high 3, medium 2, low 1, insufficient 0. */
export function confidenceBars(c: Confidence): 0 | 1 | 2 | 3 {
  return c === "high" ? 3 : c === "medium" ? 2 : c === "low" ? 1 : 0;
}

/** The classification to show, if any: only at high or medium confidence and with a range. */
export function shownClassification(d: PriceIndicatorData): PriceClass | null {
  if (d.confidence !== "high" && d.confidence !== "medium") return null;
  return d.range ? d.classification : null;
}

/** Rounds to two significant digits (98,412 → 98,000 down, 139,100 → 140,000 up), for calm edge labels. */
function nice(v: number, way: "up" | "down"): number {
  if (v <= 0) return 0;
  const step = 10 ** Math.max(0, Math.floor(Math.log10(v)) - 1);
  return (way === "up" ? Math.ceil(v / step) : Math.floor(v / step)) * step;
}

/**
 * The track's scale and the positions (0–100 %, from the inline start) of the band and the asking-price marker.
 * The scale covers the range and the asking price with a margin, so the marker never sits on an edge.
 */
export function indicatorScale(asking: number, range: { low: number; high: number }) {
  const lo = Math.min(range.low, asking);
  const hi = Math.max(range.high, asking);
  const pad = Math.max((hi - lo) * 0.25, hi * 0.05, 1);
  const min = nice(Math.max(0, lo - pad), "down");
  const max = nice(hi + pad, "up");
  const at = (v: number) => Math.round(((v - min) / (max - min)) * 1000) / 10;
  return { min, max, bandStart: at(range.low), bandEnd: at(range.high), marker: at(asking) };
}
