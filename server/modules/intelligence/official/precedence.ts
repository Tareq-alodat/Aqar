/**
 * Which source kind wins when the same metric and period comes from several (SPEC §40.15):
 * official_pdf / official_api > official_site > secondary_press > aggregator > manual.
 *
 * Tie-break (owner's decision, 2026-12-12; also in docs/intelligence/seed/README.md): when an official_pdf row and an
 * official_api row tie, whichever was APPROVED FIRST stays active and the other is stored `superseded`. To switch, a
 * super_admin retires the active row (with a reason) and approves the other. One active row per series is enforced by
 * the partial unique index `official_market_stats_one_active`.
 */
export const SOURCE_KINDS = ["official_pdf", "official_api", "official_site", "secondary_press", "aggregator", "manual"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

const RANK: Record<SourceKind, number> = { official_pdf: 5, official_api: 5, official_site: 4, secondary_press: 3, aggregator: 2, manual: 1 };

/** Higher wins. official_pdf and official_api are equal. */
export const precedence = (kind: SourceKind): number => RANK[kind];

/** True when `a` outranks `b`. */
export const outranks = (a: SourceKind, b: SourceKind): boolean => RANK[a] > RANK[b];

/**
 * True when an ACTIVE row of kind `active` keeps its place against a newcomer of kind `incoming`: the newcomer is stored
 * `superseded` unless it strictly outranks the active row. There is only ever one active row per series (a partial unique
 * index), so for equal ranks — official_pdf and official_api — the row that became active first stays; to replace it, a
 * super_admin retires it first (with a reason) and then approves the other.
 */
export const keepsPlace = (active: SourceKind, incoming: SourceKind): boolean => !outranks(incoming, active);

/** The columns that make two rows "the same metric and period" (the unique key without `source_kind`). */
export const SERIES_KEY = ["country_code", "source_code", "metric_code", "geography", "property_type", "period_type", "period_start", "period_end"] as const;
