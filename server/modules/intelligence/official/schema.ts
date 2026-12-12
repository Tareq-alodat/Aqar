import { z } from "zod";
import { SOURCE_KINDS } from "./precedence";

export const PERIOD_TYPES = ["month", "months", "quarter", "ytd", "year", "stock"] as const;
export const TIERS = ["T1", "T2", "T3", "T4", "T5", "T6"] as const;
export const FREQUENCIES = ["daily", "weekly", "monthly", "quarterly", "yearly"] as const;

/** The columns of an `official_market_stats` CSV, in the order of docs/intelligence/seed/official_market_stats_template.csv. */
export const STATS_COLUMNS = [
  "country_code", "source_code", "publisher", "source_url", "source_kind", "metric_code", "metric_ar", "metric_en", "geography_level", "geography",
  "property_type", "period_type", "period_start", "period_end", "value", "unit", "change_pct", "change_vs", "derivation", "derivation_note",
  "verification_tier", "verification_note", "published_at", "collected_at",
] as const;

export const REGISTRY_COLUMNS = [
  "source_code", "publisher", "country_code", "dataset", "frequency", "primary_url_or_pattern", "format", "fetch_method", "parser",
  "expected_lag_days", "review_required", "tier", "license_note", "status",
] as const;

const text = z.string().trim().min(1);
const optionalText = z.string().trim().transform((v) => (v === "" ? null : v));

/** "2026-11-05" as is; "2026-11" → the first of the month; "2026" → 1 January. */
export function normaliseDate(v: string): string | null {
  const s = v.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
    return d.getUTCFullYear() === +m[1]! && d.getUTCMonth() === +m[2]! - 1 && d.getUTCDate() === +m[3]! ? s : null;
  }
  m = /^(\d{4})-(\d{2})$/.exec(s);
  if (m && +m[2]! >= 1 && +m[2]! <= 12) return `${s}-01`;
  m = /^(\d{4})$/.exec(s);
  return m ? `${s}-01-01` : null;
}
const date = z.string().trim().transform((v, ctx) => {
  const d = normaliseDate(v);
  if (d === null) ctx.addIssue({ code: "custom", message: "not a date (YYYY-MM-DD, YYYY-MM or YYYY)" });
  return d as string;
});
const optionalDate = z.string().trim().transform((v, ctx) => {
  if (v === "") return null;
  const d = normaliseDate(v);
  if (d === null) ctx.addIssue({ code: "custom", message: "not a date (YYYY-MM-DD, YYYY-MM or YYYY)" });
  return d;
});
const optionalNumber = z.string().trim().transform((v, ctx) => {
  if (v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) ctx.addIssue({ code: "custom", message: "not a number" });
  return n;
});

/** One row of an official-statistics CSV. A derived row must carry its derivation note; the period must be ordered. */
export const statsRowSchema = z
  .object({
    country_code: z.string().trim().regex(/^[A-Z]{2}$/, "two capital letters"),
    source_code: text,
    publisher: text,
    source_url: text,
    source_kind: z.enum(SOURCE_KINDS),
    metric_code: z.string().trim().regex(/^[a-z0-9_]+$/, "lower-case letters, digits and underscores"),
    metric_ar: text,
    metric_en: text,
    geography_level: text,
    geography: text,
    property_type: text,
    period_type: z.enum(PERIOD_TYPES),
    period_start: date,
    period_end: date,
    value: optionalNumber,
    unit: text,
    change_pct: optionalNumber,
    change_vs: optionalText,
    derivation: z.enum(["reported", "derived"]),
    derivation_note: optionalText,
    // Official aggregates are T3 only (SPEC §40.2): any other tag could slip an aggregate past the valuation-input guard.
    verification_tier: z.literal("T3", { error: "official statistics are tier T3 only" }),
    verification_note: optionalText,
    published_at: optionalDate,
    collected_at: optionalDate,
  })
  .superRefine((r, ctx) => {
    if (r.period_end < r.period_start) ctx.addIssue({ code: "custom", path: ["period_end"], message: "before period_start" });
    if (r.derivation === "derived" && !r.derivation_note) ctx.addIssue({ code: "custom", path: ["derivation_note"], message: "a derived row needs its derivation note (the formula)" });
    if (r.value !== null && Math.abs(r.value) >= 1e12) ctx.addIssue({ code: "custom", path: ["value"], message: "out of range for numeric(18,6)" });
  });
export type StatsRow = z.infer<typeof statsRowSchema>;

const yesNo = z.string().trim().transform((v, ctx) => {
  const s = v.toLowerCase();
  if (["yes", "true", "1"].includes(s)) return true;
  if (["no", "false", "0"].includes(s)) return false;
  ctx.addIssue({ code: "custom", message: "yes or no" });
  return true;
});
const intNonNeg = z.string().trim().transform((v, ctx) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) ctx.addIssue({ code: "custom", message: "a whole number of days" });
  return n;
});

/** One row of source_registry.csv. `tier` and `status` are kept as written (the registry carries values such as "to_build" and "inactive_until_7g"). */
export const registryRowSchema = z.object({
  source_code: z.string().trim().regex(/^[A-Z0-9_]+$/, "capital letters, digits and underscores"),
  publisher: text,
  country_code: z.string().trim().regex(/^([A-Z]{2}|ALL)$/, "two capital letters or ALL"),
  dataset: text,
  frequency: z.enum(FREQUENCIES),
  primary_url_or_pattern: z.string().trim(),
  format: z.string().trim(),
  fetch_method: z.string().trim(),
  parser: z.string().trim(),
  expected_lag_days: intNonNeg,
  review_required: yesNo,
  tier: z.string().trim(),
  license_note: z.string().trim(),
  status: text,
});
export type RegistryRow = z.infer<typeof registryRowSchema>;
