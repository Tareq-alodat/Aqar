/**
 * Which source kind wins when the same metric and period comes from several (SPEC §40.15):
 * official_pdf / official_api > official_site > secondary_press > aggregator > manual.
 */
export const SOURCE_KINDS = ["official_pdf", "official_api", "official_site", "secondary_press", "aggregator", "manual"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

const RANK: Record<SourceKind, number> = { official_pdf: 5, official_api: 5, official_site: 4, secondary_press: 3, aggregator: 2, manual: 1 };

/** Higher wins. official_pdf and official_api are equal. */
export const precedence = (kind: SourceKind): number => RANK[kind];

/** True when `a` outranks `b`. */
export const outranks = (a: SourceKind, b: SourceKind): boolean => RANK[a] > RANK[b];

/** The columns that make two rows "the same metric and period" (the unique key without `source_kind`). */
export const SERIES_KEY = ["country_code", "source_code", "metric_code", "geography", "property_type", "period_type", "period_start", "period_end"] as const;
